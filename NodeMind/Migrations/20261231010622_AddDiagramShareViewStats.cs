using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NodeMind.Migrations
{
    /// <inheritdoc />
    public partial class AddDiagramShareViewStats : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "ShareUniqueUserViewCount",
                table: "Diagrams",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<long>(
                name: "ShareViewCount",
                table: "Diagrams",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.CreateTable(
                name: "DiagramShareViews",
                columns: table => new
                {
                    DiagramId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    UserId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    FirstViewedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    LastViewedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    ViewCount = table.Column<int>(type: "int", nullable: false, defaultValue: 1)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DiagramShareViews", x => new { x.DiagramId, x.UserId });
                    table.ForeignKey(
                        name: "FK_DiagramShareViews_Diagrams_DiagramId",
                        column: x => x.DiagramId,
                        principalTable: "Diagrams",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_DiagramShareViews_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateIndex(
                name: "IX_DiagramShareViews_UserId",
                table: "DiagramShareViews",
                column: "UserId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "DiagramShareViews");

            migrationBuilder.DropColumn(
                name: "ShareUniqueUserViewCount",
                table: "Diagrams");

            migrationBuilder.DropColumn(
                name: "ShareViewCount",
                table: "Diagrams");
        }
    }
}
