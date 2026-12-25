# Stage 1: Build & Publish (.NET 8 SDK on Linux)
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY NodeMind/NodeMind.csproj NodeMind/
RUN dotnet restore NodeMind/NodeMind.csproj

COPY NodeMind/ NodeMind/
WORKDIR /src/NodeMind
RUN dotnet publish NodeMind.csproj -c Release -o /app/publish /p:UseAppHost=false

# Stage 2: Runtime (ASP.NET Core 8.0 Linux)
FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS final
WORKDIR /app

# Create non-root upload directory mount point owned by built-in 'app' user
RUN mkdir -p /data/uploads && chown -R app:app /data/uploads && chmod 775 /data/uploads

COPY --from=build --chown=app:app /app/publish .

ENV ASPNETCORE_URLS=http://+:8080
ENV ASPNETCORE_ENVIRONMENT=Production
ENV Storage__UploadPath=/data/uploads

EXPOSE 8080
VOLUME ["/data/uploads"]
USER app

ENTRYPOINT ["dotnet", "NodeMind.dll"]
