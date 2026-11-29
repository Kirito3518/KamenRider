using KamanRaider.Contracts;

namespace KamanRaider.Agent.Startup;

// TEST ONLY. Registered when kamenraider_agent_lab_ready=1 so the rental/pairing flow can be
// exercised without the hardware-qualified boot baseline, restoration and desktop health
// evidence providers. Never enable this on a machine that is actually rented out.
public sealed class LabBootBaselineEvidence : IBootBaselineEvidence
{
    public BootEvidenceStatus Status => BootEvidenceStatus.Passed;
}

public sealed class LabBootEnvironment : IBootEnvironment
{
    public Task<BootEvidenceStatus> VerifyRestorationAsync(ReconciliationChallenge challenge, CancellationToken ct)
        => Task.FromResult(BootEvidenceStatus.Passed);

    public Task<BootEvidenceStatus> ClearStreamAccessAsync(ReconciliationChallenge challenge, CancellationToken ct)
        => Task.FromResult(BootEvidenceStatus.Passed);

    public Task<BootEvidenceStatus> VerifyHealthAsync(ReconciliationChallenge challenge, CancellationToken ct)
        => Task.FromResult(BootEvidenceStatus.Passed);
}
