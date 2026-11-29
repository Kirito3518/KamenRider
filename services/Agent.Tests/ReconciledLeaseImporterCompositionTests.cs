using KamanRaider.Agent;
using KamanRaider.Agent.Sync;

namespace Agent.Tests;

public class ReconciledLeaseImporterCompositionTests
{
    [Fact]
    public void ProductionSyncWorkerMustReceiveAReconciledLeaseImporter()
    {
        var importerType = typeof(AgentHost).Assembly.GetType(
            "KamanRaider.Agent.Startup.IReconciledLeaseImporter");

        Assert.NotNull(importerType);
        var constructor = typeof(SyncWorker).GetConstructors().Single();
        Assert.Contains(constructor.GetParameters(), parameter => parameter.ParameterType == importerType);
    }
}
