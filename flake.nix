{
  description = "Noucho — SvelteKit, Bun and SQLite";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { self, nixpkgs }:
    let
      eachSystem = nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" ];
    in {
      packages = eachSystem (system: {
        default = nixpkgs.legacyPackages.${system}.callPackage ./nix/package.nix {};
      });
      nixosModules.default = import ./nix/module.nix self;
      checks = eachSystem (system: {
        service = import ./nix/test.nix {
          pkgs = nixpkgs.legacyPackages.${system};
          module = self.nixosModules.default;
        };
      });
      devShells = eachSystem (system:
        let pkgs = nixpkgs.legacyPackages.${system}; in {
          default = pkgs.mkShell {
            packages = [ pkgs.bun pkgs.sqlite pkgs.curl ];
            shellHook = ''
              export DATABASE_PATH="''${DATABASE_PATH:-$PWD/data/noucho.sqlite}"
              echo "Noucho: bun install --frozen-lockfile → bun run invite → bun run dev"
            '';
          };
        });
    };
}
