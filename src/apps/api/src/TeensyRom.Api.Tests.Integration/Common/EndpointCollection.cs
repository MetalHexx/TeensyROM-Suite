namespace TeensyRom.Api.Tests.Integration.Common
{

    /// <summary>Runs on its own: its tests write settings in the one home folder the whole test process shares.</summary>
    [CollectionDefinition("Endpoint", DisableParallelization = true)]
    public class EndpointCollection : ICollectionFixture<EndpointFixture> { }
}
