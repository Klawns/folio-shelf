# Server setup

Use **Remote server** to browse your library from Obsidian desktop or mobile. Run the library server on a Linux host that can read your PDFs.

```mermaid
%%{init: {"theme":"base","themeVariables":{"background":"#202020","lineColor":"#92929a","primaryTextColor":"#eeeeee","clusterBkg":"#222222","clusterBorder":"#505050","edgeLabelBackground":"#202020"}}}%%
flowchart TB
    Desktop("Obsidian Desktop") --> HTTPS
    Mobile("Obsidian Mobile") --> HTTPS
    HTTPS("Private HTTPS<br/>Tailscale or reverse proxy") --> Server
    subgraph Host["Linux host"]
        Server("Library Server · Docker / Go")
        Server --- PDFs("PDF files")
        Server --- Catalog("Catalog & covers")
    end
    classDef standard fill:#272727,stroke:#505050,color:#eeeeee
    classDef accent fill:#302b38,stroke:#8d75be,color:#eeeeee
    class Desktop,Mobile,PDFs,Catalog standard
    class HTTPS,Server accent
    style Host fill:#222222,stroke:#505050,color:#bbbbbb
```

## Prerequisites

- Linux with Docker Engine running, the Docker Compose plugin, and Python 3.10 or later. The installer uses `sudo` for Docker commands when run as a regular user.
- A PDF folder the server can read. Mount shares hosted on another machine in Linux first.
- A private HTTPS address with a certificate trusted by your Obsidian devices.

## Private HTTPS

Connect the Linux host and each Obsidian device to your Tailscale network. Run the following on the Linux host. Enable HTTPS certificates if prompted, then copy the HTTPS address printed by Serve. [Tailscale Serve documentation](https://tailscale.com/docs/reference/tailscale-cli/serve)

```sh
sudo tailscale serve --bg http://127.0.0.1:8091
tailscale serve status
```

You can also use an existing private HTTPS proxy on the host. Forward the root of its HTTPS address to `http://127.0.0.1:8091`. Keep the service on loopback and limit access to trusted devices. The server has no built-in authentication. Avoid public port forwarding and Tailscale Funnel.

## Installation

### Docker Compose

Download and extract `folio-shelf-server-<version>.tar.gz` from the `server-<version>` release under [GitHub Releases](https://github.com/Klawns/folio-shelf/releases). The regular version tag contains the Obsidian plugin files. For versions without a server release, use the project source. From the extracted directory or repository root, run:

```sh
python3 server/scripts/instalar-biblioteca.py
```

Enter the absolute Linux path to your PDFs and your private HTTPS address, such as `https://library.example.ts.net`. Press Enter at the state directory prompt to use `state/` next to the Compose file. Review the settings and enter `s` to start the installation.

The installer prepares the `.obsidian-library` marker, downloads the published server image, checks Compose and container access, writes `.env`, and starts the server. Each release package pins the image built from that release's commit. The installer needs write access to the PDF folder if the marker is absent. Compose mounts the PDFs read-only.

### Advanced Compose configuration

To keep the catalog in a different location, enter an absolute state path outside the PDF folder. Choose a writable parent directory if the state path needs to be created. The installer accepts a Samba share hosted on the same Linux machine, such as `//linux-host/books`, when Samba's `testparm` command is installed.

For manual setup, copy [`.env.example`](../.env.example) to `.env` and set the folder and HTTPS values. Create the marker and give the configured container user read access to the PDFs and marker and write access to the state directory. Run `docker compose up -d --wait` from the directory containing the Compose file. Public images support Linux `amd64` and `arm64`. For a 32-bit ARMv7 host, build the image from source and verify that the host can run it.

### Native Linux with systemd

Use the repository source for native installation. Install Go 1.25 or later and Poppler for PDF metadata and cover generation. From the repository root, build and install the binary.

```sh
cd server
go build -trimpath -o obsidian-library .
sudo install -m 0755 obsidian-library /usr/local/bin/obsidian-library
```

Create an `obsidian-library` system user and group with read access to the PDFs and their `.obsidian-library` marker. Use a path outside home directories because the unit restricts home directory access. From the `server` directory, install and edit the environment file and install the systemd unit. The unit creates the default state directory under `/var/lib/`.

```sh
sudo install -m 0644 .env.example /etc/obsidian-library.env
sudoedit /etc/obsidian-library.env
sudo install -m 0644 obsidian-library.service /etc/systemd/system/obsidian-library.service
sudo systemctl daemon-reload
sudo systemctl enable --now obsidian-library
```

## Connect from Obsidian

1. Open the HTTPS address with `/health` appended on the device running Obsidian. Wait until `catalogReady` is `true`.
2. In **Set up library**, choose **Remote server**. Paste the private HTTPS address without `/health`, then select **Test connection**.
3. Open a book with PDF++. Select **Refresh** after the server indexes newly added PDFs.

## Maintenance

Run Compose commands from the directory containing the Compose file. Use `sudo` if your user needs it to access Docker.

- To change the PDF folder, run `python3 server/scripts/configurar-biblioteca.py` and follow the prompt.
- After remounting the PDF disk, run `docker compose up -d --force-recreate` to refresh the bind mount.
- For a manual update, back up `catalog.json` and record the current image with `docker compose config --images`. Set `LIBRARY_IMAGE` in `.env` to the published server release tag or digest you want. Run `docker compose pull obsidian-library` followed by `docker compose up -d --wait obsidian-library`. Check that `/health` reports `catalogReady: true`. To go back, restore the previous image reference and repeat the commands. Restore the backup if the previous server needs its previous catalog state.
- The public image on GHCR can be pulled without registry credentials. The release workflow tags the tested server image from the same commit as the plugin release. Set `LIBRARY_IMAGE` to use your own registry or build.
- For automatic updates from the development channel, set `LIBRARY_IMAGE=ghcr.io/klawns/folio-shelf-server:main` in `.env`. Install the update script and systemd units from `server/` on the host. Put the Compose file and `.env` in a directory writable only by administrators because the timer runs with privileges. Set `LIBRARY_COMPOSE_DIR` in `/etc/default/folio-shelf-update` to that directory. Then enable the timer:

  ```sh
  sudo install -m 0755 server/scripts/update-compose.sh /usr/local/sbin/folio-shelf-update
  sudo install -m 0644 server/folio-shelf-update.service /etc/systemd/system/
  sudo install -m 0644 server/folio-shelf-update.timer /etc/systemd/system/
  printf 'LIBRARY_COMPOSE_DIR=%s\n' /etc/folio-shelf | sudo tee /etc/default/folio-shelf-update
  sudo systemctl daemon-reload
  sudo systemctl enable --now folio-shelf-update.timer
  ```

  The timer checks every five minutes. It waits until the health check reports `catalogReady: true`. If the image cannot be downloaded, the running container stays in place. If the replacement fails to become ready, the updater restores the previous image and reuses the existing state directory. Keep a separate catalog backup in case a release changes the on-disk format. Check recent runs with `sudo journalctl -u folio-shelf-update.service` and the schedule with `systemctl list-timers folio-shelf-update.timer`.
- See [advanced configuration](configuration.md#server-options) for scan intervals and cover settings.

## Backups

Back up `catalog.json` from the state directory to preserve book IDs used by existing notes. Keep copies of your PDFs and vault separately.

## Troubleshooting

- If `/health` is unreachable, check private network access and certificate trust on the device running Obsidian.
- If `catalogReady` stays `false`, check that the PDF mount and marker are readable. View logs with `docker compose logs obsidian-library` or `sudo journalctl -u obsidian-library` for systemd.
- On Windows, choose **Local folder** for paths like `C:\Books` or `\\files.home\shares\books`. Obsidian may ask for permission to access the network host when PDF++ first opens a book from a share.
