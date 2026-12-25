# Stage 1: Build & Publish (.NET 8 SDK on Linux)
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY NodeMind/NodeMind.csproj NodeMind/
RUN dotnet restore NodeMind/NodeMind.csproj

COPY NodeMind/ NodeMind/
WORKDIR /src/NodeMind
RUN dotnet publish NodeMind.csproj -c Release -o /app/publish /p:UseAppHost=false

# Stage 2: Runtime (ASP.NET Core 8.0 Linux Debian with full ICU globalization)
FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS final
WORKDIR /app

# Install minimal curl for container HEALTHCHECK and clean apt cache immediately
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /data/uploads /data/dataprotection-keys \
    && chown -R app:app /data/uploads /data/dataprotection-keys \
    && chmod 775 /data/uploads /data/dataprotection-keys

COPY --from=build --chown=app:app /app/publish .

ENV ASPNETCORE_URLS=http://+:8080
ENV ASPNETCORE_ENVIRONMENT=Production
ENV DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=false
ENV Storage__UploadPath=/data/uploads
ENV Storage__DataProtectionKeysPath=/data/dataprotection-keys

EXPOSE 8080
VOLUME ["/data/uploads", "/data/dataprotection-keys"]

# Built-in .NET 8 non-root user (UID 1654)
USER app

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["dotnet", "NodeMind.dll"]
