using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using KamanRaider.Contracts;
using KamanRaider.Controller;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
namespace Controller.Tests;
public class EnrollmentHttpTests
{
    private static WebApplication Build(string path)=>ControllerHost.Build([],b=>{
        b.Configuration.AddInMemoryCollection(new Dictionary<string,string?> { ["InternalUrl"]="http://127.0.0.1:5101",["AgentUrl"]="https://127.0.0.1:5102",["DatabasePath"]=path,["ServiceCredential"]="secret" });
        b.WebHost.UseTestServer();b.Services.AddTransient<IStartupFilter,LoopbackTestFilter>();
    });
    [Fact] public async Task EnrollmentNonceReplayIsRejectedAfterControllerRestart() {
        var path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".db");using var key=ECDsa.Create();
        var enrollment=new EnrollmentRequest("restart-pc",Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()),"192.0.2.1","001122334455",47989,47990);
        var body=JsonSerializer.Serialize(enrollment,new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var timestamp=DateTimeOffset.UtcNow.ToUnixTimeSeconds();var nonce=Guid.NewGuid().ToString("N");
        var signature=Convert.ToBase64String(key.SignData(Encoding.UTF8.GetBytes($"restart-pc\nPOST\n/agent/enroll\n{timestamp}\n{nonce}\n{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body)))}"),HashAlgorithmName.SHA256));
        string ticket;
        await using(var first=Build(path)) {
            await first.StartAsync();var database=first.Services.GetRequiredService<KamanRaider.Controller.Data.ControllerDatabase>();ticket=database.CreateEnrollmentTicket().Ticket;
            using var client=first.GetTestClient();client.BaseAddress=new Uri("https://localhost");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            using var accepted=await Send(client);Assert.Equal(HttpStatusCode.OK,accepted.StatusCode);await first.StopAsync();
        }
        await using(var second=Build(path)) {
            await second.StartAsync();using var client=second.GetTestClient();client.BaseAddress=new Uri("https://localhost");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            using var replay=await Send(client);Assert.Equal(HttpStatusCode.Unauthorized,replay.StatusCode);
            Assert.Equal("pending",Assert.Single(second.Services.GetRequiredService<KamanRaider.Controller.Data.ControllerDatabase>().List()).ApprovalStatus);
            await second.StopAsync();
        }
        File.Delete(path);

        async Task<HttpResponseMessage> Send(HttpClient client) {
            using var request=new HttpRequestMessage(HttpMethod.Post,"/agent/enroll"){Content=new StringContent(body,Encoding.UTF8,"application/json")};
            request.Headers.Add("X-Agent-Timestamp",timestamp.ToString());request.Headers.Add("X-Agent-Nonce",nonce);request.Headers.Add("X-Agent-Signature",signature);request.Headers.Add("X-Enrollment-Ticket",ticket);
            return await client.SendAsync(request);
        }
    }
    [Fact] public async Task NewEnrollmentRequiresAnAdminIssuedTicket() {
        var path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".db");
        await using(var app=Build(path)) {
            await app.StartAsync();using var client=app.GetTestClient();client.BaseAddress=new Uri("https://localhost");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            using var key=ECDsa.Create();
            var enrollment=new EnrollmentRequest("unticketed",Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()),"192.0.2.1","001122334455",1,2);
            async Task<HttpResponseMessage> SendEnrollment(string? ticket) {
                var body=JsonSerializer.Serialize(enrollment,new JsonSerializerOptions(JsonSerializerDefaults.Web));
                var timestamp=DateTimeOffset.UtcNow.ToUnixTimeSeconds();var nonce=Guid.NewGuid().ToString();
                var data=Encoding.UTF8.GetBytes($"unticketed\nPOST\n/agent/enroll\n{timestamp}\n{nonce}\n{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body)))}");
                var request=new HttpRequestMessage(HttpMethod.Post,"/agent/enroll"){Content=new StringContent(body,Encoding.UTF8,"application/json")};
                request.Headers.Add("X-Agent-Timestamp",timestamp.ToString());request.Headers.Add("X-Agent-Nonce",nonce);request.Headers.Add("X-Agent-Signature",Convert.ToBase64String(key.SignData(data,HashAlgorithmName.SHA256)));
                if(ticket is not null)request.Headers.Add("X-Enrollment-Ticket",ticket);
                return await client.SendAsync(request);
            }
            using(var response=await SendEnrollment(null))Assert.Equal(HttpStatusCode.Unauthorized,response.StatusCode);
            client.DefaultRequestHeaders.Remove("Test-Local-Port");
            Assert.Equal(HttpStatusCode.Unauthorized,(await client.PostAsync("/internal/agent-enrollment-tickets",null)).StatusCode);
            client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
            using var ticketResponse=await client.PostAsync("/internal/agent-enrollment-tickets",null);
            Assert.Equal(HttpStatusCode.OK,ticketResponse.StatusCode);
            var issued=await ticketResponse.Content.ReadFromJsonAsync<EnrollmentTicketResponse>();Assert.NotNull(issued);
            client.DefaultRequestHeaders.Remove("X-Service-Credential");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            using(var response=await SendEnrollment(issued!.Ticket))Assert.Equal(HttpStatusCode.OK,response.StatusCode);
            await app.StopAsync();
        }
        File.Delete(path);
    }
    [Fact] public async Task SignedEnrollmentRequiredAndApprovalSurvivesHostRestart() {
        var path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".db");
        using var key=ECDsa.Create();
        var enrollment=new EnrollmentRequest("pc",Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()),"192.0.2.1","001122334455",1,2);
        await using(var app=Build(path)) {
            await app.StartAsync();using var client=app.GetTestClient();client.BaseAddress=new Uri("https://localhost");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            var body=JsonSerializer.Serialize(enrollment,new JsonSerializerOptions(JsonSerializerDefaults.Web));
            Assert.Equal(HttpStatusCode.Unauthorized,(await client.PostAsync("/agent/enroll",new StringContent(body,Encoding.UTF8,"application/json"))).StatusCode);
            client.DefaultRequestHeaders.Remove("Test-Local-Port");client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
            using var ticketResponse=await client.PostAsync("/internal/agent-enrollment-tickets",null);Assert.Equal(HttpStatusCode.OK,ticketResponse.StatusCode);
            var ticket=(await ticketResponse.Content.ReadFromJsonAsync<EnrollmentTicketResponse>())!.Ticket;
            client.DefaultRequestHeaders.Remove("X-Service-Credential");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");client.DefaultRequestHeaders.Add("X-Enrollment-Ticket",ticket);
            var timestamp=DateTimeOffset.UtcNow.ToUnixTimeSeconds();var nonce=Guid.NewGuid().ToString();
            var data=Encoding.UTF8.GetBytes($"pc\nPOST\n/agent/enroll\n{timestamp}\n{nonce}\n{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body)))}");
            client.DefaultRequestHeaders.Add("X-Agent-Timestamp",timestamp.ToString());client.DefaultRequestHeaders.Add("X-Agent-Nonce",nonce);client.DefaultRequestHeaders.Add("X-Agent-Signature",Convert.ToBase64String(key.SignData(data,HashAlgorithmName.SHA256)));
            Assert.Equal(HttpStatusCode.OK,(await client.PostAsync("/agent/enroll",new StringContent(body,Encoding.UTF8,"application/json"))).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized,(await client.PostAsync("/agent/enroll",new StringContent(body,Encoding.UTF8,"application/json"))).StatusCode);
            client.DefaultRequestHeaders.Remove("Test-Local-Port");client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
            Assert.Equal(HttpStatusCode.OK,(await client.PatchAsJsonAsync("/internal/machines/pc?expectedRevision=1",new MachineUpdate("PC",500,3,4))).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/internal/machines/pc/approve",new MachineIdentityConfirmation(Convert.ToHexString(SHA256.HashData(key.ExportSubjectPublicKeyInfo()))))).StatusCode);
            client.DefaultRequestHeaders.Add("X-Authenticated-Actor-Id","admin-user");
            Assert.Equal(HttpStatusCode.OK,(await client.PostAsJsonAsync("/internal/machines/pc/approve",new MachineIdentityConfirmation(Convert.ToHexString(SHA256.HashData(key.ExportSubjectPublicKeyInfo()))))).StatusCode);
            await app.StopAsync();
        }
        await using(var app=Build(path)) {
            await app.StartAsync();using var client=app.GetTestClient();client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
            var machine=Assert.Single((await client.GetFromJsonAsync<MachineDto[]>("/internal/machines"))!);
            Assert.Equal("approved",machine.ApprovalStatus);Assert.Equal("admin-user",machine.ApprovedBy);Assert.Equal("PC",machine.DisplayName);Assert.Equal(500,machine.HourlyPriceMinorUnits);
            await app.StopAsync();
        }
        File.Delete(path);
    }
    [Theory]
    [InlineData(null,"001122334455")]
    [InlineData("","001122334455")]
    [InlineData("not-an-ip","001122334455")]
    [InlineData("192.0.2.1",null)]
    [InlineData("192.0.2.1","")]
    [InlineData("192.0.2.1","NOTAMAC")]
    [InlineData("192.0.2.1","001122334455667788")]
    [InlineData("123456789012345678901234567890123456789012345678901234567890","001122334455")]
    public async Task SignedInvalidNetworkMetadataReturnsBadRequestWithoutInserting(string? ip,string? mac) {
        var path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".db");
        await using(var app=Build(path)) {
            await app.StartAsync();using var client=app.GetTestClient();client.BaseAddress=new Uri("https://localhost");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            using var key=ECDsa.Create();
            var body=JsonSerializer.Serialize(new EnrollmentRequest("bad",Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()),ip!,mac!,1,2),new JsonSerializerOptions(JsonSerializerDefaults.Web));
            var timestamp=DateTimeOffset.UtcNow.ToUnixTimeSeconds();var nonce=Guid.NewGuid().ToString();
            var data=Encoding.UTF8.GetBytes($"bad\nPOST\n/agent/enroll\n{timestamp}\n{nonce}\n{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body)))}");
            client.DefaultRequestHeaders.Add("X-Agent-Timestamp",timestamp.ToString());client.DefaultRequestHeaders.Add("X-Agent-Nonce",nonce);client.DefaultRequestHeaders.Add("X-Agent-Signature",Convert.ToBase64String(key.SignData(data,HashAlgorithmName.SHA256)));
            Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsync("/agent/enroll",new StringContent(body,Encoding.UTF8,"application/json"))).StatusCode);
            client.DefaultRequestHeaders.Remove("Test-Local-Port");client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
            Assert.Empty((await client.GetFromJsonAsync<MachineDto[]>("/internal/machines"))!);
            await app.StopAsync();
        }
        File.Delete(path);
    }
    [Fact] public async Task NewEnrollmentBurstReturns429WhileKnownIdentityStillEnrolls() {
        var path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".db");
        await using(var app=Build(path)) {
            await app.StartAsync();using var client=app.GetTestClient();client.BaseAddress=new Uri("https://localhost");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            using var key=ECDsa.Create();
            async Task<string> IssueTicket() {
                client.DefaultRequestHeaders.Remove("Test-Local-Port");client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
                using var issued=await client.PostAsync("/internal/agent-enrollment-tickets",null);Assert.Equal(HttpStatusCode.OK,issued.StatusCode);
                var ticket=(await issued.Content.ReadFromJsonAsync<EnrollmentTicketResponse>())!.Ticket;
                client.DefaultRequestHeaders.Remove("X-Service-Credential");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
                return ticket;
            }
            for(var index=0;index<12;index++) {
                var id=index==11?"pc0":"pc"+index;
                var ticket=await IssueTicket();
                var body=JsonSerializer.Serialize(new EnrollmentRequest(id,Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()),"192.0.2.1","001122334455",1,2),new JsonSerializerOptions(JsonSerializerDefaults.Web));
                var timestamp=DateTimeOffset.UtcNow.ToUnixTimeSeconds();var nonce=Guid.NewGuid().ToString();
                var data=Encoding.UTF8.GetBytes($"{id}\nPOST\n/agent/enroll\n{timestamp}\n{nonce}\n{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body)))}");
                using var request=new HttpRequestMessage(HttpMethod.Post,"/agent/enroll") {Content=new StringContent(body,Encoding.UTF8,"application/json")};
                request.Headers.Add("X-Agent-Timestamp",timestamp.ToString());request.Headers.Add("X-Agent-Nonce",nonce);request.Headers.Add("X-Agent-Signature",Convert.ToBase64String(key.SignData(data,HashAlgorithmName.SHA256)));
                request.Headers.Add("X-Enrollment-Ticket",ticket);
                using var response=await client.SendAsync(request);
                Assert.Equal(index==10?HttpStatusCode.TooManyRequests:HttpStatusCode.OK,response.StatusCode);
            }
            client.DefaultRequestHeaders.Remove("Test-Local-Port");client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
            Assert.Equal(10,(await client.GetFromJsonAsync<MachineDto[]>("/internal/machines"))!.Length);
            await app.StopAsync();
        }
        File.Delete(path);
    }
    [Fact] public async Task ReinstallOverwritesMachineRecordAndReturnsToPendingApproval() {
        var path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".db");
        using var key=ECDsa.Create();
        var publicKey=Convert.ToBase64String(key.ExportSubjectPublicKeyInfo());
        var fingerprint=Convert.ToHexString(SHA256.HashData(key.ExportSubjectPublicKeyInfo()));
        await using(var app=Build(path)) {
            await app.StartAsync();using var client=app.GetTestClient();client.BaseAddress=new Uri("https://localhost");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            async Task<HttpResponseMessage> Send(EnrollmentRequest request,string? ticket=null) {
                var body=JsonSerializer.Serialize(request,new JsonSerializerOptions(JsonSerializerDefaults.Web));
                var timestamp=DateTimeOffset.UtcNow.ToUnixTimeSeconds();var nonce=Guid.NewGuid().ToString("N");
                var data=Encoding.UTF8.GetBytes($"{request.MachineId}\nPOST\n/agent/enroll\n{timestamp}\n{nonce}\n{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body)))}");
                using var message=new HttpRequestMessage(HttpMethod.Post,"/agent/enroll"){Content=new StringContent(body,Encoding.UTF8,"application/json")};
                message.Headers.Add("X-Agent-Timestamp",timestamp.ToString());message.Headers.Add("X-Agent-Nonce",nonce);
                message.Headers.Add("X-Agent-Signature",Convert.ToBase64String(key.SignData(data,HashAlgorithmName.SHA256)));
                if(ticket is not null)message.Headers.Add("X-Enrollment-Ticket",ticket);
                return await client.SendAsync(message);
            }
            client.DefaultRequestHeaders.Remove("Test-Local-Port");client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
            using var ticketResponse=await client.PostAsync("/internal/agent-enrollment-tickets",null);
            var ticket=(await ticketResponse.Content.ReadFromJsonAsync<EnrollmentTicketResponse>())!.Ticket;
            client.DefaultRequestHeaders.Remove("X-Service-Credential");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            using(var enrollment=await Send(new EnrollmentRequest("pc",publicKey,"192.0.2.1","001122334455",47989,47990){Hardware=new HardwareInfo("HOST-A","CPU-A","GPU-A",1024)},ticket))
                Assert.Equal(HttpStatusCode.OK,enrollment.StatusCode);
            client.DefaultRequestHeaders.Remove("Test-Local-Port");client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
            Assert.Equal(HttpStatusCode.OK,(await client.PatchAsJsonAsync("/internal/machines/pc?expectedRevision=1",new MachineUpdate("PC-01",2000,47989,47990){VncLocalIp="192.168.1.9"})).StatusCode);
            client.DefaultRequestHeaders.Add("X-Authenticated-Actor-Id","admin-user");
            Assert.Equal(HttpStatusCode.OK,(await client.PostAsJsonAsync("/internal/machines/pc/approve",new MachineIdentityConfirmation(fingerprint))).StatusCode);
            client.DefaultRequestHeaders.Remove("X-Authenticated-Actor-Id");client.DefaultRequestHeaders.Remove("X-Service-Credential");client.DefaultRequestHeaders.Add("Test-Local-Port","5102");
            using(var reinstalled=await Send(new EnrollmentRequest("pc",publicKey,"192.0.2.44","AABBCCDDEEFF",47991,47992){Hardware=new HardwareInfo("HOST-B","CPU-B","GPU-B",2048),Reinstall=true})) {
                Assert.Equal(HttpStatusCode.OK,reinstalled.StatusCode);
                var ack=await reinstalled.Content.ReadFromJsonAsync<EnrollmentResult>();
                Assert.NotNull(ack);Assert.Equal("pending",ack!.ApprovalStatus);Assert.Equal("pc",ack.MachineId);
            }
            client.DefaultRequestHeaders.Remove("Test-Local-Port");client.DefaultRequestHeaders.Add("X-Service-Credential","secret");
            var machine=Assert.Single((await client.GetFromJsonAsync<MachineDto[]>("/internal/machines"))!);
            Assert.Equal("pending",machine.ApprovalStatus);
            Assert.Null(machine.ApprovedBy);Assert.Null(machine.ApprovedAt);
            Assert.Equal("HOST-B",machine.DisplayName);Assert.Equal("HOST-B",machine.Hostname);
            Assert.Equal("192.0.2.44",machine.LocalIp);Assert.Equal("AABBCCDDEEFF",machine.MacAddress);
            Assert.Equal(47991,machine.MoonlightPort);Assert.Equal(47992,machine.SunshinePort);
            Assert.Null(machine.VncLocalIp);
            Assert.Equal(2000,machine.HourlyPriceMinorUnits);
            Assert.Equal("rentable",machine.Availability);
            await app.StopAsync();
        }
        File.Delete(path);
    }
}
