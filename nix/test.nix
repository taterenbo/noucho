{ pkgs, module }:
pkgs.testers.runNixOSTest {
  name = "noucho";
  nodes.server = { ... }: {
    imports = [ module ];
    services.noucho = {
      enable = true;
      origin = "https://journal.example.org";
      port = 3111;
    };
    environment.systemPackages = [ pkgs.curl pkgs.sqlite ];
  };
  testScript = ''
    server.start()
    server.wait_for_unit("noucho.service")
    server.wait_for_open_port(3111)
    server.succeed("curl -fsS http://127.0.0.1:3111/login | grep -q 'ログイン' || { journalctl -u noucho --no-pager; exit 1; }")
    server.succeed("su -s /bin/sh noucho -c '/run/current-system/sw/bin/noucho-invite' | grep -q '^https://journal.example.org/register#'")
    server.succeed("systemctl restart noucho")
    server.wait_for_unit("noucho.service")
    server.wait_for_open_port(3111)
    server.succeed("curl -fsS http://127.0.0.1:3111/api/openapi.json | grep -q /api/v1/entries")
    server.succeed("su -s /bin/sh noucho -c '/run/current-system/sw/bin/noucho-backup snapshot.sqlite'")
    assert server.succeed("sqlite3 /var/lib/noucho/snapshot.sqlite 'SELECT count(*) FROM invitations'").strip() == "1"
    server.succeed("test $(stat -c %a /var/lib/noucho/noucho.sqlite) = 600")
  '';
}
