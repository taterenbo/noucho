self:
{ config, lib, pkgs, ... }:
let
  cfg = config.services.noucho;
  database = "/var/lib/noucho/noucho.sqlite";
  adminCommand = cmd: pkgs.writeShellScriptBin "noucho-${cmd}" ''
    set -eu
    cd /var/lib/noucho
    umask 077
    export DATABASE_PATH=${database}
    export ORIGIN=${lib.escapeShellArg cfg.origin}
    unset PASSKEY_ORIGIN
    exec ${cfg.package}/bin/noucho-${cmd} "$@"
  '';
in {
  options.services.noucho = {
    enable = lib.mkEnableOption "Noucho farm journal";
    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      description = "Noucho package used for the server and administration commands.";
    };
    origin = lib.mkOption {
      type = lib.types.strMatching "https://[a-z0-9.-]+(:[0-9]+)?";
      example = "https://noucho.example.com";
      description = "Public HTTPS origin without a trailing slash, used for WebAuthn.";
    };
    port = lib.mkOption {
      type = lib.types.port;
      default = 3000;
      description = "Local HTTP port on 127.0.0.1 behind the reverse proxy.";
    };
  };
  config = lib.mkIf cfg.enable {
    users.groups.noucho = {};
    users.users.noucho = { isSystemUser = true; group = "noucho"; };
    environment.systemPackages = map adminCommand [ "invite" "backup" ];
    systemd.services.noucho = {
      description = "Noucho farm journal";
      wantedBy = [ "multi-user.target" ];
      environment = {
        DATABASE_PATH = database;
        ORIGIN = cfg.origin;
        HOST = "127.0.0.1";
        PORT = toString cfg.port;
      };
      serviceConfig = {
        ExecStart = "${cfg.package}/bin/noucho";
        User = "noucho";
        Group = "noucho";
        WorkingDirectory = "/var/lib/noucho";
        StateDirectory = "noucho";
        StateDirectoryMode = "0700";
        UMask = "0077";
        Restart = "on-failure";
        RestartSec = 5;
        NoNewPrivileges = true;
        PrivateTmp = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        PrivateDevices = true;
        CapabilityBoundingSet = "";
      };
    };
  };
}
