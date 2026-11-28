using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Dispatchly.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddSupportParty : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_support_messages_order_id",
                table: "support_messages");

            migrationBuilder.AddColumn<string>(
                name: "party",
                table: "support_messages",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                // Every message so far is in a customer's chat.
                defaultValue: "Customer");

            migrationBuilder.CreateIndex(
                name: "ix_support_messages_order_id_party",
                table: "support_messages",
                columns: new[] { "order_id", "party" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_support_messages_order_id_party",
                table: "support_messages");

            migrationBuilder.DropColumn(
                name: "party",
                table: "support_messages");

            migrationBuilder.CreateIndex(
                name: "ix_support_messages_order_id",
                table: "support_messages",
                column: "order_id");
        }
    }
}
