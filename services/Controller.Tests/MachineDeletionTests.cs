using KamanRaider.Contracts;
using KamanRaider.Controller;
using KamanRaider.Controller.Data;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
namespace Controller.Tests;

/// <summary>
/// Soft deletion (retire) keeps a machine's row so all rental/command/payment history survives.
/// Only an offline, idle, approved machine may be deleted; the Agent is refused until restore or a
/// fresh-ticket enrollment brings it back as pending.
/// </summary>
public class MachineDeletionTests
{
    /// <summary>Drives a lease through natural expiry with the Agent offline, leaving no held allocation.</summary>
    private static async Task<(LeaseFixture Fixture, LeaseDto Lease)> ExpiredLeaseAsync()
    {
        var fixture = new LeaseFixture();
        var lease = await fixture.Active();
        fixture.Time.Now = lease.ExpiresAtUtc!.Value;
        var ending = await fixture.Leases.GetLeaseAsync(lease.Id, default);
        Assert.Equal("ending", ending!.State);
        fixture.Time.Now = fixture.Time.Now.AddSeconds(61);
        fixture.ForceMachineOffline();
        return (fixture, lease);
    }

    private static long CountAudit(string path, string action)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Pooling = false }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT COUNT(*) FROM machine_deletion_audit WHERE action=$action";
        command.Parameters.AddWithValue("$action", action);
        return (long)command.ExecuteScalar()!;
    }

    private static long Count(string path, string sql)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Pooling = false }.ToString());
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return (long)command.ExecuteScalar()!;
    }

    [Fact]
    public async Task DeleteHidesMachineButKeepsLeaseHistoryAndAudit()
    {
        var (f, lease) = await ExpiredLeaseAsync();
        using var _ = f;
        var machine = f.Db.List().Single();
        Assert.False(machine.AllocationHeld);

        f.Db.DeleteMachine("pc", "admin-1", machine.ConfigRevision);

        Assert.Empty(f.Db.List());
        var deleted = Assert.Single(f.Db.ListDeleted());
        Assert.Equal("pc", deleted.MachineId);
        Assert.NotNull(deleted.DeletedAtUtc);
        Assert.Equal("admin-1", deleted.DeletedBy);
        Assert.Equal(machine.ConfigRevision + 1, deleted.ConfigRevision);
        Assert.Equal("ending", f.Db.GetLease(lease.Id)!.State);
        Assert.Equal(1, CountAudit(f.Path, "delete"));
        Assert.Equal(0, CountAudit(f.Path, "restore"));
        Assert.Equal(1, Count(f.Path, "SELECT COUNT(*) FROM leases WHERE machine_id='pc'"));
    }

    [Fact]
    public async Task RestoreBringsBackMachineWithSettingsAndAudit()
    {
        var (f, _) = await ExpiredLeaseAsync();
        using var __ = f;
        var machine = f.Db.List().Single();
        f.Db.DeleteMachine("pc", "admin-1", machine.ConfigRevision);
        var deleted = Assert.Single(f.Db.ListDeleted());

        f.Db.RestoreMachine("pc", "admin-2", deleted.ConfigRevision);

        var restored = Assert.Single(f.Db.List());
        Assert.Equal("pc", restored.MachineId);
        Assert.Equal("approved", restored.ApprovalStatus);
        Assert.Equal(machine.HourlyPriceMinorUnits, restored.HourlyPriceMinorUnits);
        Assert.Null(restored.DeletedAtUtc);
        Assert.Null(restored.DeletedBy);
        Assert.Equal(deleted.ConfigRevision + 1, restored.ConfigRevision);
        Assert.Empty(f.Db.ListDeleted());
        Assert.Equal(1, CountAudit(f.Path, "delete"));
        Assert.Equal(1, CountAudit(f.Path, "restore"));
        Assert.Throws<KeyNotFoundException>(() => f.Db.RestoreMachine("pc", "admin-2", restored.ConfigRevision));
        // Restored machine can be rented again (offline, idle, clearing window already elapsed).
        var next = await f.Create("after-restore", "bob");
        Assert.Equal("preparing", next.State);
    }

    [Fact]
    public void DeleteRejectsOnlineMachine()
    {
        using var f = new LeaseFixture();
        var machine = f.Db.List().Single();
        Assert.Throws<InvalidOperationException>(() => f.Db.DeleteMachine("pc", "admin-1", machine.ConfigRevision));
        Assert.Single(f.Db.List());
        Assert.Empty(f.Db.ListDeleted());
    }

    [Fact]
    public async Task DeleteRejectsHeldAllocationAndPreparingLease()
    {
        using (var f = new LeaseFixture())
        {
            await f.Active();
            f.ForceMachineOffline();
            var machine = f.Db.List().Single();
            Assert.True(machine.AllocationHeld);
            Assert.Throws<InvalidOperationException>(() => f.Db.DeleteMachine("pc", "admin-1", machine.ConfigRevision));
            Assert.Single(f.Db.List());
        }
        using (var f = new LeaseFixture())
        {
            await f.Create();
            f.ForceMachineOffline();
            var machine = f.Db.List().Single();
            Assert.True(machine.AllocationHeld);
            Assert.Throws<InvalidOperationException>(() => f.Db.DeleteMachine("pc", "admin-1", machine.ConfigRevision));
            Assert.Single(f.Db.List());
        }
    }

    [Fact]
    public async Task DeleteRejectsStaleRevisionPendingCommandAndPendingMachine()
    {
        var (f, _) = await ExpiredLeaseAsync();
        using var __ = f;
        var machine = f.Db.List().Single();
        Assert.Throws<InvalidOperationException>(() => f.Db.DeleteMachine("pc", "admin-1", machine.ConfigRevision + 5));

        var boot = f.Db.List().Single().ConfigRevision; // unchanged; read for clarity
        using (var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = f.Path, Pooling = false }.ToString()))
        {
            connection.Open();
            using var pending = connection.CreateCommand();
            pending.CommandText = "INSERT INTO command_outbox(command_id,type,rental_id,machine_id,lease_revision,boot_id,valid_until,payload) VALUES('cmd-pending','ShutdownMachine',NULL,'pc',0,'boot',$until,'{}')";
            pending.Parameters.AddWithValue("$until", f.Time.Now.AddMinutes(5).ToUnixTimeMilliseconds());
            Assert.Equal(1, pending.ExecuteNonQuery());
        }
        Assert.Throws<InvalidOperationException>(() => f.Db.DeleteMachine("pc", "admin-1", machine.ConfigRevision));
        Assert.Single(f.Db.List());

        using var key = ECDsa.Create();
        f.Db.EnrollWithTicket(new("pending", Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()), "192.0.2.1", "001122334455", 3, 4));
        var pendingMachine = f.Db.List().Single(x => x.MachineId == "pending");
        Assert.Throws<InvalidOperationException>(() => f.Db.DeleteMachine("pending", "admin-1", pendingMachine.ConfigRevision));
        Assert.Contains(f.Db.List(), x => x.MachineId == "pending");
    }

    [Fact]
    public async Task DeletedMachineCannotSyncReconcileRentOrOpenVnc()
    {
        var (f, _) = await ExpiredLeaseAsync();
        using var __ = f;
        var machine = f.Db.List().Single();
        f.Db.DeleteMachine("pc", "admin-1", machine.ConfigRevision);

        var sync = f.Db.SyncLegacy("pc", new("boot", "192.0.2.1", "001122334455", machine.ConfigRevision, "ready", []));
        Assert.Equal(401, sync.StatusCode);
        Assert.Throws<KeyNotFoundException>(() => f.Db.Reconcile("pc", new("boot", machine.ConfigRevision, true)));
        await Assert.ThrowsAsync<InvalidOperationException>(() => f.Leases.CreateLeaseAsync("alice", "pc", 60, "after-delete", default));
        Assert.Throws<UnauthorizedAccessException>(() => f.Db.CreateAdminVncTicket("pc", "admin-1", "http://localhost:3000"));
    }

    [Fact]
    public async Task ReEnrollingDeletedMachineRequiresFreshTicketAndReturnsPending()
    {
        var (f, _) = await ExpiredLeaseAsync();
        using var __ = f;
        var machine = f.Db.List().Single();
        f.Db.DeleteMachine("pc", "admin-1", machine.ConfigRevision);
        var request = new EnrollmentRequest("pc", Convert.ToBase64String(f.AgentKey.ExportSubjectPublicKeyInfo()), "192.0.2.1", "001122334455", 1, 2);

        Assert.Throws<UnauthorizedAccessException>(() => f.Db.Enroll(request));
        Assert.Throws<UnauthorizedAccessException>(() => f.Db.Enroll(request, "not-a-real-ticket"));

        var ticket = f.Db.CreateEnrollmentTicket();
        var revived = f.Db.Enroll(request, ticket.Ticket);
        Assert.Equal("pending", revived.ApprovalStatus);
        var row = Assert.Single(f.Db.List());
        Assert.Equal("pc", row.MachineId);
        Assert.Equal("pending", row.ApprovalStatus);
        Assert.Null(row.DeletedAtUtc);
        Assert.Null(row.DeletedBy);
        Assert.Empty(f.Db.ListDeleted());
    }

    [Fact]
    public async Task DeletionHttpEndpointsRequireAdminRoleAndRoundTrip()
    {
        var (f, _) = await ExpiredLeaseAsync();
        using var __ = f;
        var machine = f.Db.List().Single();
        await using var app = ControllerHost.Build([], b =>
        {
            b.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["InternalUrl"] = "http://127.0.0.1:5101",
                ["AgentUrl"] = "https://127.0.0.1:5102",
                ["DatabasePath"] = f.Path,
                ["ServiceCredential"] = "secret",
            });
            b.WebHost.UseTestServer();
            b.Services.AddTransient<IStartupFilter, LoopbackTestFilter>();
            b.Services.AddSingleton<TimeProvider>(f.Time);
        });
        await app.StartAsync();
        using var client = app.GetTestClient();
        client.DefaultRequestHeaders.Add("X-Service-Credential", "secret");
        var deleteUrl = $"/internal/machines/{machine.MachineId}/delete";
        var restoreUrl = $"/internal/machines/{machine.MachineId}/restore";

        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync(deleteUrl, new MachineDeletionRequest(machine.ConfigRevision))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/internal/machines/deleted")).StatusCode);

        client.DefaultRequestHeaders.Add("X-Authenticated-Actor-Id", "admin-http");
        client.DefaultRequestHeaders.Add("X-Authenticated-Actor-Role", "admin");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(deleteUrl, new MachineDeletionRequest(machine.ConfigRevision))).StatusCode);
        Assert.Empty(f.Db.List());
        var deleted = Assert.Single(f.Db.ListDeleted());
        Assert.Equal("admin-http", deleted.DeletedBy);
        var listed = await client.GetFromJsonAsync<MachineDto[]>("/internal/machines/deleted");
        Assert.Equal("pc", Assert.Single(listed!).MachineId);

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync(restoreUrl, new MachineDeletionRequest(deleted.ConfigRevision))).StatusCode);
        Assert.Single(f.Db.List());
        Assert.Empty(f.Db.ListDeleted());
        Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsJsonAsync(restoreUrl, new MachineDeletionRequest(deleted.ConfigRevision + 1))).StatusCode);
    }
}
