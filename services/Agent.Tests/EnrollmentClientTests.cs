using System.Net;
using System.Text;
using System.Text.Json;
using KamanRaider.Agent.Identity;
using KamanRaider.Agent.Enrollment;
using KamanRaider.Controller.Security;
namespace Agent.Tests;
public class EnrollmentClientTests
{
    [Fact] public async Task EnrollmentSignsMetadataAndRejectsHttp() {
        var dir=Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString());
        using(var identity=DeviceIdentity.LoadOrCreate(dir)) {
            using var handler=new VerifyHandler(identity);using var client=new HttpClient(handler);
            var enrollment=new EnrollmentClient(client,identity);
            var ticket=new string('A',43);
            var result=await enrollment.EnrollAsync(new Uri("https://controller:5102"),"192.0.2.1","001122334455",47989,47990,ticket,CancellationToken.None);
            Assert.True(handler.Verified);
            Assert.Equal(identity.MachineId,result.MachineId);
            Assert.Equal("pending",result.ApprovalStatus);
            Assert.Equal(ticket,handler.EnrollmentTicket);
            Assert.False(handler.ReinstallRequested);
            var reinstalled=await enrollment.EnrollAsync(new Uri("https://controller:5102"),"192.0.2.1","001122334455",47989,47990,ticket,null,CancellationToken.None,true);
            Assert.True(handler.ReinstallRequested);
            Assert.Equal(identity.MachineId,reinstalled.MachineId);
            await Assert.ThrowsAsync<ArgumentException>(()=>enrollment.EnrollAsync(new Uri("https://controller:5102"),"192.0.2.1","001122334455",1,2,"not-a-ticket",CancellationToken.None));
            await Assert.ThrowsAsync<ArgumentException>(()=>enrollment.EnrollAsync(new Uri("http://controller"),"192.0.2.1","001122334455",1,2,ticket,CancellationToken.None));
        }
        Directory.Delete(dir,true);
    }
    private sealed class VerifyHandler(DeviceIdentity identity):HttpMessageHandler {
        public bool Verified {get;private set;}
        public bool ReinstallRequested {get;private set;}
        public string? EnrollmentTicket {get;private set;}
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token) {
            EnrollmentTicket=request.Headers.GetValues("X-Enrollment-Ticket").Single();
            var body=await request.Content!.ReadAsStringAsync(token);
            var timestamp=request.Headers.GetValues("X-Agent-Timestamp").Single();
            Verified=new AgentAuthentication().VerifySignature(identity.MachineId,identity.PublicKey,"POST","/agent/enroll",timestamp,request.Headers.GetValues("X-Agent-Nonce").Single(),Encoding.UTF8.GetBytes(body),request.Headers.GetValues("X-Agent-Signature").Single()) is not null;
            using var document=JsonDocument.Parse(body);
            Assert.Equal("192.0.2.1",document.RootElement.GetProperty("localIp").GetString());
            ReinstallRequested=document.RootElement.TryGetProperty("reinstall",out var reinstall)&&reinstall.GetBoolean();
            return new HttpResponseMessage(Verified?HttpStatusCode.OK:HttpStatusCode.Unauthorized) {
                Content=new StringContent(JsonSerializer.Serialize(new {machineId=identity.MachineId,approvalStatus="pending"}))
            };
        }
    }
}
