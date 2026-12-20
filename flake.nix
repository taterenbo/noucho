{
  description = "Noucho — SvelteKit + SQLite development shell";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { nixpkgs, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      eachSystem = nixpkgs.lib.genAttrs systems;
    in {
      devShells = eachSystem (system:
        let pkgs = import nixpkgs { inherit system; }; in {
          default = pkgs.mkShell {
            packages = [ pkgs.nodejs_24 pkgs.pnpm_10 pkgs.sqlite pkgs.curl ];
            shellHook = ''
              export DATABASE_PATH="''${DATABASE_PATH:-$PWD/data/noucho.sqlite}"
              echo "Noucho: pnpm install → pnpm invite → pnpm dev"
            '';
          };
        });
    };
}
