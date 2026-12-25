using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace NodeMind.Data;

public class NodeMindDbContextFactory : IDesignTimeDbContextFactory<NodeMindDbContext>
{
    public NodeMindDbContext CreateDbContext(string[] args)
    {
        var optionsBuilder = new DbContextOptionsBuilder<NodeMindDbContext>();
        optionsBuilder.UseSqlServer(
            "Server=(localdb)\\MSSQLLocalDB;Database=NodeMindDb;Trusted_Connection=True;MultipleActiveResultSets=true;TrustServerCertificate=True");
        return new NodeMindDbContext(optionsBuilder.Options);
    }
}
