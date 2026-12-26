using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NodeMind.Migrations
{
    /// <inheritdoc />
    public partial class AddPublicGalleryAndUserProfileSlug : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "Bio",
                table: "Users",
                type: "nvarchar(500)",
                maxLength: 500,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "nvarchar(300)",
                oldMaxLength: 300,
                oldNullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PublicProfileSlug",
                table: "Users",
                type: "nvarchar(40)",
                maxLength: 40,
                nullable: true);

            // Expand-only backfill: assign every existing user a deterministic, unique, non-email,
            // non-sequential alphanumeric public profile slug before enforcing NOT NULL + UNIQUE.
            migrationBuilder.Sql(@"
UPDATE [Users]
SET [PublicProfileSlug] = LOWER(CONCAT('u', SUBSTRING(CONVERT(varchar(64), HASHBYTES('SHA2_256', CAST([Id] AS varbinary(16))), 2), 1, 14)))
WHERE [PublicProfileSlug] IS NULL OR LTRIM(RTRIM([PublicProfileSlug])) = '';
");

            migrationBuilder.AlterColumn<string>(
                name: "PublicProfileSlug",
                table: "Users",
                type: "nvarchar(40)",
                maxLength: 40,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "nvarchar(40)",
                oldMaxLength: 40,
                oldNullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "IsListedInGallery",
                table: "Diagrams",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "PublishedAt",
                table: "Diagrams",
                type: "datetimeoffset",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_Users_PublicProfileSlug",
                table: "Users",
                column: "PublicProfileSlug",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Diagrams_IsListedInGallery_PublishedAt_UpdatedAt",
                table: "Diagrams",
                columns: new[] { "IsListedInGallery", "PublishedAt", "UpdatedAt" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Users_PublicProfileSlug",
                table: "Users");

            migrationBuilder.DropIndex(
                name: "IX_Diagrams_IsListedInGallery_PublishedAt_UpdatedAt",
                table: "Diagrams");

            migrationBuilder.DropColumn(
                name: "PublicProfileSlug",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "IsListedInGallery",
                table: "Diagrams");

            migrationBuilder.DropColumn(
                name: "PublishedAt",
                table: "Diagrams");

            migrationBuilder.AlterColumn<string>(
                name: "Bio",
                table: "Users",
                type: "nvarchar(300)",
                maxLength: 300,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "nvarchar(500)",
                oldMaxLength: 500,
                oldNullable: true);
        }
    }
}
