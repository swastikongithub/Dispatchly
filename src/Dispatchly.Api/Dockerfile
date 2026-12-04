# The API, which also runs the city simulator (PLAN.md §9). Built from the repository root:
#   docker build -f src/Dispatchly.Api/Dockerfile .
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
# Restore from the project files alone first, so a code change doesn't redo it.
COPY global.json Directory.Build.props Directory.Packages.props ./
COPY src/Dispatchly.Domain/Dispatchly.Domain.csproj src/Dispatchly.Domain/
COPY src/Dispatchly.Application/Dispatchly.Application.csproj src/Dispatchly.Application/
COPY src/Dispatchly.Infrastructure/Dispatchly.Infrastructure.csproj src/Dispatchly.Infrastructure/
COPY src/Dispatchly.Simulator/Dispatchly.Simulator.csproj src/Dispatchly.Simulator/
COPY src/Dispatchly.Api/Dispatchly.Api.csproj src/Dispatchly.Api/
RUN dotnet restore src/Dispatchly.Api
COPY src/ src/
RUN dotnet publish src/Dispatchly.Api -c Release --no-restore -o /app

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app .
# Not root. Listens on 8080 (the image's ASPNETCORE_HTTP_PORTS).
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Dispatchly.Api.dll"]
