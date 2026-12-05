using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using KamanRaider.Agent.Hardware;
using KamanRaider.Agent.Identity;
using Microsoft.Extensions.Options;
namespace KamanRaider.Agent.Enrollment;
public sealed class EnrollmentWorker(IOptions<AgentOptions> options,ILogger<EnrollmentWorker> logger,HostHardwareCollector hardwareCollector):BackgroundService
{
    /// <summary>
    /// Marker written by the elevated installer when the operator deliberately reinstalled the Agent
    /// over an existing installation. It asks the Controller to overwrite the existing machine
    /// record (same identity) instead of keeping the previous approval and Agent-reported data.
    /// </summary>
    internal const string ReinstallRequestFileName="reinstall-request.json";
    protected override async Task ExecuteAsync(CancellationToken stoppingToken) {
        var settings=options.Value;
        using var identity=DeviceIdentity.LoadOrCreate(settings.DataDirectory);
        // Platform certificate validation is mandatory. Installation provisions the trusted controller certificate.
        using var http=new HttpClient {Timeout=TimeSpan.FromSeconds(15)};
        var client=new EnrollmentClient(http,identity);
        var enrollmentTicket=new EnrollmentTicketStore(settings.DataDirectory);
        var reinstallRequestPath=Path.Combine(settings.DataDirectory,ReinstallRequestFileName);
        // Display-only hardware identity for the machine's initial name/specs; never gates enrollment.
        var hardware=hardwareCollector.Collect();
        while(!stoppingToken.IsCancellationRequested) {
            try {
                var adapter=NetworkInterface.GetAllNetworkInterfaces().Single(x=>x.Id==settings.NetworkAdapterId);
                var address=adapter.GetIPProperties().UnicastAddresses.First(x=>x.Address.AddressFamily==AddressFamily.InterNetwork).Address.ToString();
                var reinstallRequested=File.Exists(reinstallRequestPath);
                var result=await client.EnrollAsync(new Uri(settings.ControllerUrl),address,adapter.GetPhysicalAddress().ToString(),settings.MoonlightPort,settings.SunshinePort,enrollmentTicket.ReadIfPresent(),hardware,stoppingToken,reinstallRequested);
                var fingerprint=Convert.ToHexString(SHA256.HashData(Convert.FromBase64String(identity.PublicKey)));
                await new EnrollmentReceiptStore(settings.DataDirectory).SaveAsync(result,fingerprint,stoppingToken);
                enrollmentTicket.Clear();
                if(reinstallRequested) {
                    // The Controller has overwritten the machine record; do not repeat the overwrite.
                    try { File.Delete(reinstallRequestPath); }
                    catch(Exception ex) when(ex is IOException or UnauthorizedAccessException) { logger.LogWarning("The reinstall marker could not be removed ({ErrorType}); the Controller will be asked to overwrite the machine record again.",ex.GetType().Name); }
                }
                return;
            } catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested) {return;}
            catch(Exception ex) when(ex is HttpRequestException or OperationCanceledException or InvalidOperationException or NetworkInformationException or IOException or System.Text.Json.JsonException) {
                // Do not log requests, credentials or private identity material.
                logger.LogWarning("Enrollment unavailable; retrying in 5 seconds ({ErrorType})",ex.GetType().Name);
            }
            await Task.Delay(TimeSpan.FromSeconds(5),stoppingToken);
        }
    }
}
