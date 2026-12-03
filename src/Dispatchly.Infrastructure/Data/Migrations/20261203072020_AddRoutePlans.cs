using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NetTopologySuite.Geometries;

#nullable disable

namespace Dispatchly.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddRoutePlans : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<TimeSpan>(
                name: "pickup_duration",
                table: "orders",
                type: "interval",
                nullable: false,
                defaultValue: new TimeSpan(0, 0, 0, 0, 0));

            migrationBuilder.AddColumn<LineString>(
                name: "pickup_route",
                table: "orders",
                type: "geography (linestring, 4326)",
                nullable: true);

            migrationBuilder.AddColumn<TimeSpan>(
                name: "route_duration",
                table: "orders",
                type: "interval",
                nullable: false,
                defaultValue: new TimeSpan(0, 0, 0, 0, 0));

            // Orders placed before routing: their straight line at the 18 km/h it was timed at, and
            // no way to the restaurant yet; a rider's next position plans one.
            migrationBuilder.Sql(
                """
                UPDATE orders
                SET route_duration = make_interval(secs => distance_meters / (18 / 3.6)),
                    pickup_route = 'SRID=4326;LINESTRING EMPTY'::geography;
                """);

            migrationBuilder.AlterColumn<LineString>(
                name: "pickup_route",
                table: "orders",
                type: "geography (linestring, 4326)",
                nullable: false,
                oldClrType: typeof(LineString),
                oldType: "geography (linestring, 4326)",
                oldNullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "pickup_duration",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "pickup_route",
                table: "orders");

            migrationBuilder.DropColumn(
                name: "route_duration",
                table: "orders");
        }
    }
}
