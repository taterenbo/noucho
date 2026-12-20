{ lib, stdenvNoCC, bun, cacert, makeWrapper }:
let
  deps = stdenvNoCC.mkDerivation {
    name = "noucho-deps-${builtins.substring 0 12 (builtins.hashFile "sha256" ../bun.lock)}";
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [ ../package.json ../bun.lock ];
    };
    nativeBuildInputs = [ bun cacert ];
    dontFixup = true;
    buildPhase = ''
      export HOME="$TMPDIR"
      bun install --frozen-lockfile --ignore-scripts --backend copyfile --cpu '*'
    '';
    installPhase = "mv node_modules $out";
    outputHashMode = "recursive";
    outputHashAlgo = "sha256";
    outputHash = "sha256-HPm9uXpi+R7LQsEQO/ikvudMdS/hM7MwmhhMYa7kYtY=";
  };
in stdenvNoCC.mkDerivation {
  pname = "noucho";
  version = (lib.importJSON ../package.json).version;
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../package.json ../bun.lock ../tsconfig.json ../vite.config.ts ../src ../scripts ../tests
    ];
  };
  nativeBuildInputs = [ bun makeWrapper ];
  buildPhase = ''
    export HOME="$TMPDIR"
    cp -r ${deps} node_modules
    chmod -R u+w node_modules
    bun run check
    bun run build
    for cmd in invite backup; do
      bun build --target=bun scripts/$cmd.js --outdir=cli
    done
  '';
  doCheck = true;
  checkPhase = "bun test";
  installPhase = ''
    mkdir -p $out/{bin,lib}
    cp -r build cli $out/lib/
    makeWrapper ${bun}/bin/bun $out/bin/noucho --add-flags "--no-install $out/lib/build/index.js"
    for cmd in invite backup; do
      makeWrapper ${bun}/bin/bun $out/bin/noucho-$cmd --add-flags "--no-install $out/lib/cli/$cmd.js"
    done
  '';
  meta.mainProgram = "noucho";
}
