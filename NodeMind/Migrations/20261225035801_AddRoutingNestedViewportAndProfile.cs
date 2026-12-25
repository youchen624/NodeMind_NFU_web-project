using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NodeMind.Migrations
{
    /// <inheritdoc />
    public partial class AddRoutingNestedViewportAndProfile : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "AvatarFileName",
                table: "Users",
                type: "nvarchar(255)",
                maxLength: 255,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Bio",
                table: "Users",
                type: "nvarchar(300)",
                maxLength: 300,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "DisplayName",
                table: "Users",
                type: "nvarchar(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "InnerViewX",
                table: "DiagramNodes",
                type: "float",
                nullable: false,
                defaultValue: 0.0);

            migrationBuilder.AddColumn<double>(
                name: "InnerViewY",
                table: "DiagramNodes",
                type: "float",
                nullable: false,
                defaultValue: 0.0);

            migrationBuilder.AddColumn<double>(
                name: "InnerViewZoom",
                table: "DiagramNodes",
                type: "float",
                nullable: false,
                defaultValue: 1.0);

            migrationBuilder.AddColumn<bool>(
                name: "ShowChildBadge",
                table: "DiagramNodes",
                type: "bit",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<double>(
                name: "LabelPositionT",
                table: "DiagramEdges",
                type: "float",
                nullable: false,
                defaultValue: 0.5);

            migrationBuilder.AddColumn<string>(
                name: "WaypointsJson",
                table: "DiagramEdges",
                type: "nvarchar(max)",
                nullable: true);

            // Convert legacy nested child nodes (ParentNodeId IS NOT NULL) from root absolute coordinates
            // into local coordinates relative to their direct parent container using a deterministic snapshot.
            migrationBuilder.Sql(@"
DECLARE @OrigPos TABLE (Id uniqueidentifier PRIMARY KEY, PosX float, PosY float);
INSERT INTO @OrigPos (Id, PosX, PosY)
SELECT Id, PosX, PosY FROM DiagramNodes;

UPDATE n
SET n.PosX = o.PosX - p.PosX,
    n.PosY = o.PosY - p.PosY
FROM DiagramNodes n
INNER JOIN @OrigPos o ON n.Id = o.Id
INNER JOIN @OrigPos p ON n.ParentNodeId = p.Id
WHERE n.ParentNodeId IS NOT NULL;
");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "AvatarFileName",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "Bio",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "DisplayName",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "InnerViewX",
                table: "DiagramNodes");

            migrationBuilder.DropColumn(
                name: "InnerViewY",
                table: "DiagramNodes");

            migrationBuilder.DropColumn(
                name: "InnerViewZoom",
                table: "DiagramNodes");

            migrationBuilder.DropColumn(
                name: "ShowChildBadge",
                table: "DiagramNodes");

            migrationBuilder.DropColumn(
                name: "LabelPositionT",
                table: "DiagramEdges");

            migrationBuilder.DropColumn(
                name: "WaypointsJson",
                table: "DiagramEdges");
        }
    }
}
