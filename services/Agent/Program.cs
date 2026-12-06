using Microsoft.Extensions.DependencyInjection.Extensions;
using KamanRaider.Agent.Configuration;
using KamanRaider.Agent.Hardware;
using KamanRaider.Agent.Leases;
using KamanRaider.Agent.Power;
using KamanRaider.Agent.Preparation;
using KamanRaider.Agent.Startup;
using KamanRaider.Agent.Sunshine;
using KamanRaider.Agent.Sync;

namespace KamanRaider.Agent;
public sealed class AgentOptions
{
    public string ControllerUrl { get; set; } = "";
    public string DataDirectory { get; set; } = "";
    public int MoonlightPort { get; set; }
    public int SunshinePort { get; set; }
    public string NetworkAdapterId { get; set; } = "";
    public bool IsValid() => Uri.TryCreate(ControllerUrl, UriKind.Absolute, out var url) && url.Scheme == "https"
        && Path.IsPathFullyQualified(DataDirectory) && MoonlightPort is > 0 and <= 65535
        && SunshinePort is > 0 and <= 65535 && !string.IsNullOrWhiteSpace(NetworkAdapterId);
}
public static class AgentHost
{
    public static IHost Build(string[] args, Action<HostApplicationBuilder>? configure = null)
    {
        var builder = Host.CreateApplicationBuilder(args);
        configure?.Invoke(builder);
        builder.Services.AddWindowsService(options => options.ServiceName = "KamenRaider Agent");
        builder.Services.AddOptions<AgentOptions>().Bind(builder.Configuration)
            .Validate(o => o.IsValid(), "HTTPS ControllerUrl, absolute DataDirectory, valid MoonlightPort/SunshinePort and NetworkAdapterId are required.").ValidateOnStart();
        builder.Services.AddHostedService<KamanRaider.Agent.Enrollment.EnrollmentWorker>();
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.TryAddSingleton<KamanRaider.Agent.Hardware.IHardwareSource, KamanRaider.Agent.Hardware.WindowsHostHardwareSource>();
        builder.Services.TryAddSingleton<KamanRaider.Agent.Hardware.HostHardwareCollector>();
        builder.Services.TryAddSingleton<KamanRaider.Agent.Sunshine.SunshineCredentialSyncSignal>();
        builder.Services.TryAddSingleton(sp =>
        {
            if (!OperatingSystem.IsWindows())
                throw new PlatformNotSupportedException("Sunshine credential storage requires Windows ACLs.");
            return new KamanRaider.Agent.Sunshine.SunshineAppliedCredentialStore(
                sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<AgentOptions>>().Value.DataDirectory,
                KamanRaider.Agent.Sunshine.WindowsSunshineCredentialStore.ResolveAgentServiceSid());
        });
        builder.Services.TryAddSingleton(typeof(KamanRaider.Agent.Sunshine.WindowsSunshineCredentialStore), sp =>
        {
            if (!OperatingSystem.IsWindows())
                throw new PlatformNotSupportedException("Sunshine credential storage requires Windows ACLs.");
            return new KamanRaider.Agent.Sunshine.WindowsSunshineCredentialStore(
                sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<AgentOptions>>().Value.DataDirectory,
                KamanRaider.Agent.Sunshine.WindowsSunshineCredentialStore.ResolveAgentServiceSid(),
                new KamanRaider.Agent.Sunshine.WindowsDpapiMachineSecretProtector());
        });
        builder.Services.TryAddSingleton<KamanRaider.Agent.Sunshine.IMaintenanceFenceReader, KamanRaider.Agent.Sunshine.WindowsMaintenanceFenceReader>();
        builder.Services.AddSingleton<KamanRaider.Agent.Leases.IBootClock, KamanRaider.Agent.Leases.WindowsBootClock>();

        // 0jay-style Sunshine control: local REST only. Liveness of the two Sunshine endpoints
        // decides readiness; pairing/unpairing is the only stream gate. The probe authenticates
        // with the fleet Sunshine credential when one is stored, because Sunshine builds that
        // enforce API authentication reject unauthenticated /api/apps even on loopback.
        builder.Services.AddSingleton<KamanRaider.Agent.Sunshine.ISunshineLivenessProbe>(sp =>
        {
            var credentialStore = sp.GetRequiredService<KamanRaider.Agent.Sunshine.WindowsSunshineCredentialStore>();
            return new KamanRaider.Agent.Sunshine.SunshineLivenessProbe(credentialProvider: () =>
            {
                try { return credentialStore.Load(); }
                catch (Exception) { return null; }
            });
        });
        builder.Services.AddSingleton<KamanRaider.Agent.Sunshine.SunshineLivenessMonitor>();
        builder.Services.AddSingleton<KamanRaider.Agent.Sunshine.ISunshineLiveness>(sp =>
            sp.GetRequiredService<KamanRaider.Agent.Sunshine.SunshineLivenessMonitor>());
        builder.Services.AddHostedService(sp => sp.GetRequiredService<KamanRaider.Agent.Sunshine.SunshineLivenessMonitor>());

        // Parsec renter-account integration: boot key + parsecd capability, desktop UI automation,
        // signed status reporting, and one-attempt-at-a-time manager.
        builder.Services.AddSingleton<KamanRaider.Agent.Parsec.ParsecCapabilityProvider>();
        builder.Services.AddHostedService(sp => sp.GetRequiredService<KamanRaider.Agent.Parsec.ParsecCapabilityProvider>());
        builder.Services.AddSingleton<KamanRaider.Agent.Parsec.IParsecDesktopAutomation, KamanRaider.Agent.Parsec.ParsecInteractiveRunner>();
        builder.Services.AddSingleton<KamanRaider.Agent.Identity.IAgentRequestSigner>(sp =>
            KamanRaider.Agent.Identity.DeviceIdentity.LoadOrCreate(
                sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<AgentOptions>>().Value.DataDirectory));
        builder.Services.AddSingleton<KamanRaider.Agent.Parsec.IParsecStatusReporter>(sp =>
        {
            var options = sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<AgentOptions>>().Value;
            return new KamanRaider.Agent.Parsec.ParsecStatusHttpReporter(
                new HttpClient { Timeout = TimeSpan.FromSeconds(10) },
                new Uri(options.ControllerUrl),
                sp.GetRequiredService<KamanRaider.Agent.Identity.IAgentRequestSigner>(),
                sp.GetRequiredService<TimeProvider>(),
                sp.GetRequiredService<ILogger<KamanRaider.Agent.Parsec.ParsecStatusHttpReporter>>());
        });
        builder.Services.AddSingleton(sp =>
        {
            var capability = sp.GetRequiredService<KamanRaider.Agent.Parsec.ParsecCapabilityProvider>();
            return new KamanRaider.Agent.Parsec.ParsecManager(
                capability,
                sp.GetRequiredService<KamanRaider.Agent.Parsec.IParsecStatusReporter>(),
                sp.GetRequiredService<KamanRaider.Agent.Parsec.IParsecDesktopAutomation>(),
                sp.GetRequiredService<ILogger<KamanRaider.Agent.Parsec.ParsecManager>>(),
                sp.GetRequiredService<TimeProvider>(),
                () => capability.ExecutablePath);
        });
        builder.Services.AddSingleton(sp =>
        {
            var options = sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<AgentOptions>>().Value;
            var configuration = sp.GetRequiredService<KamanRaider.Agent.Configuration.AppliedConfiguration>();
            var appliedCredentialStore = sp.GetRequiredService<KamanRaider.Agent.Sunshine.SunshineAppliedCredentialStore>();
            var credentialStore = sp.GetRequiredService<KamanRaider.Agent.Sunshine.WindowsSunshineCredentialStore>();
            var liveness = sp.GetRequiredService<KamanRaider.Agent.Sunshine.ISunshineLiveness>();
            return new KamanRaider.Agent.Sunshine.SunshineService(
                () => configuration.Current,
                () =>
                {
                    try { return appliedCredentialStore.Read(); }
                    catch (Exception) { return 0; }
                },
                () => credentialStore.Load(),
                () => liveness.Current.Ready,
                () => sp.GetRequiredService<KamanRaider.Agent.Leases.LeaseEnforcer>().CurrentPairingScope,
                liveness,
                Microsoft.Extensions.Options.Options.Create(options),
                sp.GetRequiredService<TimeProvider>(),
                sp.GetRequiredService<ILogger<KamanRaider.Agent.Sunshine.SunshineService>>());
        });
        builder.Services.AddSingleton<KamanRaider.Agent.Sunshine.ISunshinePairingSession>(sp =>
            sp.GetRequiredService<KamanRaider.Agent.Sunshine.SunshineService>());
        builder.Services.AddSingleton<KamanRaider.Agent.Sunshine.IStreamCleanup>(sp =>
            new KamanRaider.Agent.Leases.AgentStreamCleanup(
                sp.GetRequiredService<KamanRaider.Agent.Sunshine.ISunshinePairingSession>(),
                sp.GetRequiredService<KamanRaider.Agent.Parsec.ParsecManager>(),
                sp.GetRequiredService<ILogger<KamanRaider.Agent.Leases.AgentStreamCleanup>>()));
        builder.Services.AddSingleton<KamanRaider.Agent.Sunshine.ISunshineAdmin>(sp =>
            sp.GetRequiredService<KamanRaider.Agent.Sunshine.SunshineService>());

        // TEST ONLY: kamenraider_agent_lab_ready=1 lets a lab machine report ready without the
        // hardware-qualified boot/restoration/desktop evidence providers. It must never be
        // set on a machine that is actually rented out. Sunshine liveness is still required.
        if (string.Equals(Environment.GetEnvironmentVariable("kamenraider_agent_lab_ready"), "1", StringComparison.Ordinal))
        {
            builder.Services.TryAddSingleton<KamanRaider.Agent.Startup.IBootEnvironment, KamanRaider.Agent.Startup.LabBootEnvironment>();
            builder.Services.TryAddSingleton<KamanRaider.Agent.Startup.IBootBaselineEvidence, KamanRaider.Agent.Startup.LabBootBaselineEvidence>();
        }
        builder.Services.TryAddSingleton<KamanRaider.Agent.Startup.IBootEnvironment>(sp =>
            new KamanRaider.Agent.Startup.AgentBootEnvironment(
                () => sp.GetRequiredService<KamanRaider.Agent.Sunshine.ISunshinePairingSession>(),
                () => sp.GetService<KamanRaider.Agent.Parsec.ParsecManager>(),
                sp.GetService<ILogger<KamanRaider.Agent.Startup.AgentBootEnvironment>>()));
        builder.Services.TryAddSingleton<KamanRaider.Agent.Startup.IBootBaselineEvidence, KamanRaider.Agent.Startup.UnvalidatedBootBaselineEvidence>();
        builder.Services.AddSingleton<KamanRaider.Agent.Power.WindowsShutdown>();
        builder.Services.AddSingleton<KamanRaider.Agent.Power.IShutdown>(sp => new KamanRaider.Agent.Power.BoundedShutdown(sp.GetRequiredService<KamanRaider.Agent.Power.WindowsShutdown>(), TimeSpan.FromSeconds(15)));
        builder.Services.AddSingleton(sp => new KamanRaider.Agent.Configuration.AppliedConfiguration(
            sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<AgentOptions>>().Value.DataDirectory));
        builder.Services.AddSingleton(sp => new KamanRaider.Agent.Leases.LeaseStore(sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<AgentOptions>>().Value.DataDirectory));
        builder.Services.AddSingleton<KamanRaider.Agent.Leases.LeaseEnforcer>();
        builder.Services.TryAddSingleton<KamanRaider.Agent.Preparation.IMachinePreparation, KamanRaider.Agent.Preparation.LeaseMachinePreparation>();
        builder.Services.TryAddSingleton<KamanRaider.Agent.Startup.IReconciledLeaseImporter, KamanRaider.Agent.Startup.LeaseEnforcerReconciledLeaseImporter>();
        builder.Services.AddSingleton<KamanRaider.Agent.Sync.LeaseCommandDispatcher>();
        builder.Services.AddHostedService<KamanRaider.Agent.Leases.LeaseEnforcementWorker>();
        builder.Services.AddHostedService<KamanRaider.Agent.Sync.SyncWorker>();
        // Applies the fleet-wide Sunshine management credential delivered over signed HTTPS.
        // This is Agent-only: it never runs Sunshine.exe --creds or edits Sunshine's own configuration.
        builder.Services.AddHostedService<KamanRaider.Agent.Sunshine.SunshineCredentialWorker>();
        return builder.Build();
    }
}

public class Program
{
    public static int Main(string[] args)
    {
        if (args.Length > 0 && string.Equals(args[0], "--provision-sunshine-credentials", StringComparison.OrdinalIgnoreCase))
            return KamanRaider.Agent.Sunshine.SunshineCredentialProvisionCommand.Run(args);

        AgentHost.Build(args).Run();
        return 0;
    }
}
