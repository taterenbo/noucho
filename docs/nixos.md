# NixOS で農帖を運用する

農帖の flake は Bun とアプリをまとめたパッケージ、NixOS モジュール、VM テストを提供します。サーバーに Node.js や pnpm を別途インストールする必要はありません。

## 導入

農帖のソースを取得し、サーバーの flake に入力を追加します。例では農帖の Git リポジトリを `/srv/src/noucho` に置き、使用するコミットをチェックアウトしておきます。Git の入力には追跡ファイルだけを含め、DB と秘密情報はリポジトリ外で管理してください。

```nix
inputs.noucho.url = "git+file:///srv/src/noucho";
```

`outputs` の引数に `noucho` を加え、対象ホストの `nixpkgs.lib.nixosSystem` の `modules` に以下を追加します。ドメインとメールアドレスは自分のものに置き換えます。

```nix
noucho.nixosModules.default
({ config, ... }: {
  services.noucho = {
    enable = true;
    origin = "https://noucho.example.com";
    port = 3000;
  };

  # 同じホストで Caddy を使う場合。既存のプロキシがあればそちらに設定します。
  services.caddy = {
    enable = true;
    email = "admin@example.com";
    virtualHosts."noucho.example.com".extraConfig = ''
      reverse_proxy 127.0.0.1:${toString config.services.noucho.port}
    '';
  };
  networking.firewall.allowedTCPPorts = [ 80 443 ];
})
```

公開 DNS をサーバーに向け、プロキシに HTTP/HTTPS が届くようにします。農帖は 127.0.0.1 のみで待ち受けます。3000 番を外部に開ける必要はありません。パスキーの登録前に、末尾のスラッシュを除いた公開 HTTPS オリジンと `origin` が一致することを確認します。

サーバーの flake ディレクトリで実行します。更新時は農帖側のコミットを切り替えてから `nix flake update noucho` でロックを更新します。

```sh
sudo nixos-rebuild switch --flake .#ホスト名
systemctl status noucho
journalctl -u noucho -b
curl -fsS https://noucho.example.com/login >/dev/null
sudo -u noucho /run/current-system/sw/bin/noucho-invite
```

表示されたリンクで最初の管理者を登録します。招待・復旧リンクは１回限りで24時間有効です。管理者が全員ログインできない場合は、同じコマンドに `--recover 登録済みメールアドレス` を付けてください。復旧登録の完了時にその利用者の旧パスキー・セッション・AI 接続キーが失効します。

## データの保全

サービスは専用ユーザー `noucho` で動作し、`/var/lib/noucho/noucho.sqlite` を使用します。サービスと管理コマンドは同じ DB を参照します。初回の既存 DB 移行とアップデート前には必ずバックアップを取ります。

```sh
sudo -u noucho /run/current-system/sw/bin/noucho-backup "backups/$(date +%Y%m%d-%H%M%S).sqlite"
```

相対パスは `/var/lib/noucho` 基準です。既存ファイルは上書きできません。バックアップは認証情報を含むため、アクセスを制限し、別のディスクやホストにも保管します。自動バックアップは別途設定してください。

移行・復元時は `sudo systemctl stop noucho` で停止し、現在の DB と同名の `-wal`・`-shm` があれば本体と一緒に退避します。空いた場所にバックアップを配置します。

```sh
sudo install -o noucho -g noucho -m 0600 /path/to/backup.sqlite /var/lib/noucho/noucho.sqlite
sudo systemctl start noucho
```

NixOS のロールバックでは DB は戻りません。別のホスト名で登録したパスキーが使えない場合は、移行先で復旧リンクを発行します。

## 開発時の検証

農帖のリポジトリで `nix build` を実行すると、型チェック・ビルド・テストを経て `result/bin` にサーバーと管理コマンドができます。`nix flake check` は KVM が使える Linux 上で NixOS の仮想マシンを起動し、ログイン画面、招待、再起動、バックアップと DB の権限を検証します。

依存を更新した際は `bun.lock` と `nix/package.nix` の依存ハッシュを一緒に更新します。`outputHash` を一時的に `lib.fakeHash` として `nix build` を実行し、依存の変更内容を確認したうえで報告されたハッシュを設定し、再ビルドします。
