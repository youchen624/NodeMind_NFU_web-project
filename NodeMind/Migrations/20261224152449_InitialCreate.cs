using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NodeMind.Migrations
{
    /// <inheritdoc />
    public partial class InitialCreate : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "Users",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Username = table.Column<string>(type: "nvarchar(50)", maxLength: 50, nullable: false),
                    Email = table.Column<string>(type: "nvarchar(150)", maxLength: 150, nullable: false),
                    PasswordHash = table.Column<string>(type: "nvarchar(256)", maxLength: 256, nullable: false),
                    PasswordSalt = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                    ActiveSessionTokenHash = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: true),
                    SessionLastSeenAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    RegisterDeviceHash = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: true),
                    RegisterDeviceTokenHash = table.Column<string>(type: "nvarchar(128)", maxLength: 128, nullable: true),
                    PreferredTheme = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "dark"),
                    PreferredLanguage = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "zh-TW"),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Users", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "Diagrams",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    OwnerId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Title = table.Column<string>(type: "nvarchar(120)", maxLength: 120, nullable: false),
                    Description = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: true),
                    BackgroundColor = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: true),
                    GridEnabled = table.Column<bool>(type: "bit", nullable: false, defaultValue: true),
                    GridSnapEnabled = table.Column<bool>(type: "bit", nullable: false, defaultValue: true),
                    GridSize = table.Column<int>(type: "int", nullable: false, defaultValue: 20),
                    GridStyle = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "dots"),
                    DefaultEdgeCurve = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "bezier"),
                    DefaultEdgeLineStyle = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "solid"),
                    DefaultEdgeArrowType = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "forward"),
                    ViewportX = table.Column<double>(type: "float", nullable: false),
                    ViewportY = table.Column<double>(type: "float", nullable: false),
                    ViewportZoom = table.Column<double>(type: "float", nullable: false, defaultValue: 1.0),
                    IsPublic = table.Column<bool>(type: "bit", nullable: false, defaultValue: false),
                    ShareToken = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: true),
                    AllowPublicDownload = table.Column<bool>(type: "bit", nullable: false, defaultValue: true),
                    Revision = table.Column<int>(type: "int", nullable: false, defaultValue: 1),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Diagrams", x => x.Id);
                    table.ForeignKey(
                        name: "FK_Diagrams_Users_OwnerId",
                        column: x => x.OwnerId,
                        principalTable: "Users",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateTable(
                name: "DiagramNodes",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    DiagramId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    ParentNodeId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    NodeType = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false, defaultValue: "node"),
                    Shape = table.Column<string>(type: "nvarchar(20)", maxLength: 20, nullable: false, defaultValue: "rounded"),
                    Title = table.Column<string>(type: "nvarchar(500)", maxLength: 500, nullable: false),
                    Content = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    ImageSourceType = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "none"),
                    ImageFileName = table.Column<string>(type: "nvarchar(255)", maxLength: 255, nullable: true),
                    ImageExternalUrl = table.Column<string>(type: "nvarchar(1000)", maxLength: 1000, nullable: true),
                    ImageFit = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "contain"),
                    PosX = table.Column<double>(type: "float", nullable: false),
                    PosY = table.Column<double>(type: "float", nullable: false),
                    Width = table.Column<double>(type: "float", nullable: false),
                    Height = table.Column<double>(type: "float", nullable: false),
                    ZIndex = table.Column<int>(type: "int", nullable: false),
                    FillColor = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    TextColor = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    BorderColor = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    BorderWidth = table.Column<double>(type: "float", nullable: false, defaultValue: 2.0),
                    BorderStyle = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "solid"),
                    BorderRadius = table.Column<double>(type: "float", nullable: false, defaultValue: 8.0),
                    FontSize = table.Column<int>(type: "int", nullable: false, defaultValue: 14),
                    IsCollapsed = table.Column<bool>(type: "bit", nullable: false, defaultValue: false),
                    CollapsedWidth = table.Column<double>(type: "float", nullable: true),
                    CollapsedHeight = table.Column<double>(type: "float", nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DiagramNodes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_DiagramNodes_DiagramNodes_ParentNodeId",
                        column: x => x.ParentNodeId,
                        principalTable: "DiagramNodes",
                        principalColumn: "Id");
                    table.ForeignKey(
                        name: "FK_DiagramNodes_Diagrams_DiagramId",
                        column: x => x.DiagramId,
                        principalTable: "Diagrams",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateTable(
                name: "DiagramPermissions",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    DiagramId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Role = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false),
                    GrantedByUserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DiagramPermissions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_DiagramPermissions_Diagrams_DiagramId",
                        column: x => x.DiagramId,
                        principalTable: "Diagrams",
                        principalColumn: "Id");
                    table.ForeignKey(
                        name: "FK_DiagramPermissions_Users_GrantedByUserId",
                        column: x => x.GrantedByUserId,
                        principalTable: "Users",
                        principalColumn: "Id");
                    table.ForeignKey(
                        name: "FK_DiagramPermissions_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateTable(
                name: "DiagramEdges",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    DiagramId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    SourceNodeId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    TargetNodeId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    SourceAnchorMode = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "auto"),
                    SourceAnchorX = table.Column<double>(type: "float", nullable: true),
                    SourceAnchorY = table.Column<double>(type: "float", nullable: true),
                    TargetAnchorMode = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "auto"),
                    TargetAnchorX = table.Column<double>(type: "float", nullable: true),
                    TargetAnchorY = table.Column<double>(type: "float", nullable: true),
                    ArrowType = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "forward"),
                    CurveType = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "bezier"),
                    LineStyle = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false, defaultValue: "solid"),
                    Color = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    StrokeWidth = table.Column<double>(type: "float", nullable: false, defaultValue: 2.0),
                    Label = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: true),
                    CreatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DiagramEdges", x => x.Id);
                    table.ForeignKey(
                        name: "FK_DiagramEdges_DiagramNodes_SourceNodeId",
                        column: x => x.SourceNodeId,
                        principalTable: "DiagramNodes",
                        principalColumn: "Id");
                    table.ForeignKey(
                        name: "FK_DiagramEdges_DiagramNodes_TargetNodeId",
                        column: x => x.TargetNodeId,
                        principalTable: "DiagramNodes",
                        principalColumn: "Id");
                    table.ForeignKey(
                        name: "FK_DiagramEdges_Diagrams_DiagramId",
                        column: x => x.DiagramId,
                        principalTable: "Diagrams",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateIndex(
                name: "IX_DiagramEdges_DiagramId",
                table: "DiagramEdges",
                column: "DiagramId");

            migrationBuilder.CreateIndex(
                name: "IX_DiagramEdges_SourceNodeId",
                table: "DiagramEdges",
                column: "SourceNodeId");

            migrationBuilder.CreateIndex(
                name: "IX_DiagramEdges_TargetNodeId",
                table: "DiagramEdges",
                column: "TargetNodeId");

            migrationBuilder.CreateIndex(
                name: "IX_DiagramNodes_DiagramId",
                table: "DiagramNodes",
                column: "DiagramId");

            migrationBuilder.CreateIndex(
                name: "IX_DiagramNodes_ParentNodeId",
                table: "DiagramNodes",
                column: "ParentNodeId");

            migrationBuilder.CreateIndex(
                name: "IX_DiagramPermissions_DiagramId_UserId",
                table: "DiagramPermissions",
                columns: new[] { "DiagramId", "UserId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_DiagramPermissions_GrantedByUserId",
                table: "DiagramPermissions",
                column: "GrantedByUserId");

            migrationBuilder.CreateIndex(
                name: "IX_DiagramPermissions_UserId",
                table: "DiagramPermissions",
                column: "UserId");

            migrationBuilder.CreateIndex(
                name: "IX_Diagrams_OwnerId",
                table: "Diagrams",
                column: "OwnerId");

            migrationBuilder.CreateIndex(
                name: "IX_Diagrams_ShareToken",
                table: "Diagrams",
                column: "ShareToken",
                unique: true,
                filter: "[ShareToken] IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_Users_Email",
                table: "Users",
                column: "Email",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Users_RegisterDeviceHash",
                table: "Users",
                column: "RegisterDeviceHash");

            migrationBuilder.CreateIndex(
                name: "IX_Users_RegisterDeviceTokenHash",
                table: "Users",
                column: "RegisterDeviceTokenHash");

            migrationBuilder.CreateIndex(
                name: "IX_Users_Username",
                table: "Users",
                column: "Username",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "DiagramEdges");

            migrationBuilder.DropTable(
                name: "DiagramPermissions");

            migrationBuilder.DropTable(
                name: "DiagramNodes");

            migrationBuilder.DropTable(
                name: "Diagrams");

            migrationBuilder.DropTable(
                name: "Users");
        }
    }
}
