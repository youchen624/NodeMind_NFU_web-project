using Microsoft.EntityFrameworkCore;
using NodeMind.Models.Entities;

namespace NodeMind.Data;

public class NodeMindDbContext : DbContext
{
    public NodeMindDbContext(DbContextOptions<NodeMindDbContext> options) : base(options)
    {
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<Diagram> Diagrams => Set<Diagram>();
    public DbSet<DiagramNode> DiagramNodes => Set<DiagramNode>();
    public DbSet<DiagramEdge> DiagramEdges => Set<DiagramEdge>();
    public DbSet<DiagramPermission> DiagramPermissions => Set<DiagramPermission>();
    public DbSet<DiagramShareView> DiagramShareViews => Set<DiagramShareView>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<User>(entity =>
        {
            entity.ToTable("Users");
            entity.HasKey(u => u.Id);
            entity.Property(u => u.Username).HasMaxLength(50).IsRequired();
            entity.Property(u => u.Email).HasMaxLength(150).IsRequired();
            entity.Property(u => u.DisplayName).HasMaxLength(60);
            entity.Property(u => u.PublicProfileSlug).HasMaxLength(40).IsRequired();
            entity.Property(u => u.Bio).HasMaxLength(500);
            entity.Property(u => u.AvatarFileName).HasMaxLength(255);
            entity.Property(u => u.PasswordHash).HasMaxLength(256);
            entity.Property(u => u.PasswordSalt).HasMaxLength(64);
            entity.Property(u => u.GoogleSubjectId).HasMaxLength(128);
            entity.Property(u => u.GoogleEmail).HasMaxLength(150);
            entity.Property(u => u.GooglePictureUrl).HasMaxLength(500);
            entity.Property(u => u.ActiveSessionTokenHash).HasMaxLength(128);
            entity.Property(u => u.RegisterDeviceHash).HasMaxLength(128);
            entity.Property(u => u.RegisterDeviceTokenHash).HasMaxLength(128);
            entity.Property(u => u.PreferredTheme).HasMaxLength(16).HasDefaultValue("dark").IsRequired();
            entity.Property(u => u.PreferredLanguage).HasMaxLength(16).HasDefaultValue("zh-TW").IsRequired();

            entity.HasIndex(u => u.Username).IsUnique();
            entity.HasIndex(u => u.Email).IsUnique();
            entity.HasIndex(u => u.PublicProfileSlug).IsUnique();
            entity.HasIndex(u => u.GoogleSubjectId).IsUnique().HasFilter("[GoogleSubjectId] IS NOT NULL");
            entity.HasIndex(u => u.RegisterDeviceTokenHash);
            entity.HasIndex(u => u.RegisterDeviceHash);
        });

        modelBuilder.Entity<Diagram>(entity =>
        {
            entity.ToTable("Diagrams");
            entity.HasKey(d => d.Id);
            entity.Property(d => d.Title).HasMaxLength(120).IsRequired();
            entity.Property(d => d.Description).HasMaxLength(500);
            entity.Property(d => d.BackgroundColor).HasMaxLength(32);
            entity.Property(d => d.GridEnabled).HasDefaultValue(true);
            entity.Property(d => d.GridSnapEnabled).HasDefaultValue(true);
            entity.Property(d => d.GridSize).HasDefaultValue(20);
            entity.Property(d => d.GridStyle).HasMaxLength(16).HasDefaultValue("dots").IsRequired();
            entity.Property(d => d.DefaultEdgeCurve).HasMaxLength(16).HasDefaultValue("bezier").IsRequired();
            entity.Property(d => d.DefaultEdgeLineStyle).HasMaxLength(16).HasDefaultValue("solid").IsRequired();
            entity.Property(d => d.DefaultEdgeArrowType).HasMaxLength(16).HasDefaultValue("forward").IsRequired();
            entity.Property(d => d.ViewportZoom).HasDefaultValue(1.0);
            entity.Property(d => d.IsPublic).HasDefaultValue(false);
            entity.Property(d => d.ShareToken).HasMaxLength(64);
            entity.Property(d => d.AllowPublicDownload).HasDefaultValue(true);
            entity.Property(d => d.IsListedInGallery).HasDefaultValue(false);
            entity.Property(d => d.PublishedAt);
            entity.Property(d => d.ShareViewCount).HasDefaultValue(0L);
            entity.Property(d => d.ShareUniqueUserViewCount).HasDefaultValue(0);
            entity.Property(d => d.Revision).HasDefaultValue(1);

            entity.HasIndex(d => d.ShareToken).IsUnique().HasFilter("[ShareToken] IS NOT NULL");
            entity.HasIndex(d => d.OwnerId);
            entity.HasIndex(d => new { d.IsListedInGallery, d.PublishedAt, d.UpdatedAt });

            entity.HasOne(d => d.Owner)
                .WithMany(u => u.OwnedDiagrams)
                .HasForeignKey(d => d.OwnerId)
                .OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<DiagramNode>(entity =>
        {
            entity.ToTable("DiagramNodes");
            entity.HasKey(n => n.Id);
            entity.Property(n => n.NodeType).HasMaxLength(20).HasDefaultValue("node").IsRequired();
            entity.Property(n => n.Shape).HasMaxLength(20).HasDefaultValue("rounded").IsRequired();
            entity.Property(n => n.Title).HasMaxLength(500).IsRequired();
            entity.Property(n => n.Content).IsRequired();
            entity.Property(n => n.ImageSourceType).HasMaxLength(16).HasDefaultValue("none").IsRequired();
            entity.Property(n => n.ImageFileName).HasMaxLength(255);
            entity.Property(n => n.ImageExternalUrl).HasMaxLength(1000);
            entity.Property(n => n.ImageFit).HasMaxLength(16).HasDefaultValue("contain").IsRequired();
            entity.Property(n => n.FillColor).HasMaxLength(32).IsRequired();
            entity.Property(n => n.TextColor).HasMaxLength(32).IsRequired();
            entity.Property(n => n.BorderColor).HasMaxLength(32).IsRequired();
            entity.Property(n => n.BorderWidth).HasDefaultValue(2.0);
            entity.Property(n => n.BorderStyle).HasMaxLength(16).HasDefaultValue("solid").IsRequired();
            entity.Property(n => n.BorderRadius).HasDefaultValue(8.0);
            entity.Property(n => n.FontSize).HasDefaultValue(14);
            entity.Property(n => n.IsCollapsed).HasDefaultValue(false);
            entity.Property(n => n.InnerViewX).HasDefaultValue(0.0);
            entity.Property(n => n.InnerViewY).HasDefaultValue(0.0);
            entity.Property(n => n.InnerViewZoom).HasDefaultValue(1.0);
            entity.Property(n => n.ShowChildBadge).HasDefaultValue(true);
            entity.Property(n => n.IsChecked).HasDefaultValue(false);

            entity.HasIndex(n => n.DiagramId);
            entity.HasIndex(n => n.ParentNodeId);

            entity.HasOne(n => n.Diagram)
                .WithMany(d => d.Nodes)
                .HasForeignKey(n => n.DiagramId)
                .OnDelete(DeleteBehavior.NoAction);

            entity.HasOne(n => n.ParentNode)
                .WithMany(p => p.ChildNodes)
                .HasForeignKey(n => n.ParentNodeId)
                .OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<DiagramEdge>(entity =>
        {
            entity.ToTable("DiagramEdges");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.SourceAnchorMode).HasMaxLength(16).HasDefaultValue("auto").IsRequired();
            entity.Property(e => e.TargetAnchorMode).HasMaxLength(16).HasDefaultValue("auto").IsRequired();
            entity.Property(e => e.ArrowType).HasMaxLength(16).HasDefaultValue("forward").IsRequired();
            entity.Property(e => e.CurveType).HasMaxLength(16).HasDefaultValue("bezier").IsRequired();
            entity.Property(e => e.LineStyle).HasMaxLength(16).HasDefaultValue("solid").IsRequired();
            entity.Property(e => e.Color).HasMaxLength(32).IsRequired();
            entity.Property(e => e.StrokeWidth).HasDefaultValue(2.0);
            entity.Property(e => e.Label).HasMaxLength(200);
            entity.Property(e => e.WaypointsJson);
            entity.Property(e => e.LabelPositionT).HasDefaultValue(0.5);

            entity.HasIndex(e => e.DiagramId);
            entity.HasIndex(e => e.SourceNodeId);
            entity.HasIndex(e => e.TargetNodeId);

            entity.HasOne(e => e.Diagram)
                .WithMany(d => d.Edges)
                .HasForeignKey(e => e.DiagramId)
                .OnDelete(DeleteBehavior.NoAction);

            entity.HasOne(e => e.SourceNode)
                .WithMany(n => n.OutgoingEdges)
                .HasForeignKey(e => e.SourceNodeId)
                .OnDelete(DeleteBehavior.NoAction);

            entity.HasOne(e => e.TargetNode)
                .WithMany(n => n.IncomingEdges)
                .HasForeignKey(e => e.TargetNodeId)
                .OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<DiagramPermission>(entity =>
        {
            entity.ToTable("DiagramPermissions");
            entity.HasKey(p => p.Id);
            entity.Property(p => p.Role).HasMaxLength(16).IsRequired();

            entity.HasIndex(p => new { p.DiagramId, p.UserId }).IsUnique();
            entity.HasIndex(p => p.UserId);

            entity.HasOne(p => p.Diagram)
                .WithMany(d => d.Permissions)
                .HasForeignKey(p => p.DiagramId)
                .OnDelete(DeleteBehavior.NoAction);

            entity.HasOne(p => p.User)
                .WithMany(u => u.DiagramPermissions)
                .HasForeignKey(p => p.UserId)
                .OnDelete(DeleteBehavior.NoAction);

            entity.HasOne(p => p.GrantedByUser)
                .WithMany(u => u.GrantedPermissions)
                .HasForeignKey(p => p.GrantedByUserId)
                .OnDelete(DeleteBehavior.NoAction);
        });

        modelBuilder.Entity<DiagramShareView>(entity =>
        {
            entity.ToTable("DiagramShareViews");
            entity.HasKey(v => new { v.DiagramId, v.UserId });
            entity.Property(v => v.FirstViewedAt).IsRequired();
            entity.Property(v => v.LastViewedAt).IsRequired();
            entity.Property(v => v.ViewCount).HasDefaultValue(1);

            entity.HasIndex(v => v.UserId);

            entity.HasOne(v => v.Diagram)
                .WithMany(d => d.ShareViews)
                .HasForeignKey(v => v.DiagramId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(v => v.User)
                .WithMany(u => u.DiagramShareViews)
                .HasForeignKey(v => v.UserId)
                .OnDelete(DeleteBehavior.NoAction);
        });
    }
}
