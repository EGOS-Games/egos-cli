# @egos/cli

`egos`, the command line for [EGOS](https://egos.games). Node 20 or later.

```sh
npm install -g @egos/cli        # or: npx @egos/cli …
```

## Log in

Create a personal access token in EGOS Studio (Settings → AI & API access), then pipe it in:

```sh
egos login --with-token < token.txt
egos whoami
```

The token is checked with the API and stored in the OS keychain (Keychain on macOS, Credential Manager on Windows, the Secret Service on Linux). Where there is no keychain, it goes in `credentials.json` in the config directory, readable by you only: mode 0600 in a 0700 directory on macOS and Linux. On Windows, file modes don't apply; the file is in your own profile (`%APPDATA%\egos`), so it has that folder's access list: you, Administrators and SYSTEM. Set `EGOS_CREDENTIAL_STORE=file` to always use the file.

### Which API a token goes to

- `egos login` sends the token to the public API, or to the one you give with `--api-url` on the command line. It never uses `EGOS_API_URL`, so a value planted in a repo's `.envrc` or a CI environment can't receive a token you paste.
- A stored login only ever talks to the API it was created for. A `--api-url` or `EGOS_API_URL` naming another API is refused (exit 2) before anything is sent.
- `EGOS_TOKEN` may use `EGOS_API_URL`, since both come from the same environment.
- Every API URL must be `https`; plain `http` is allowed only to `localhost`, `127.0.0.1` or `[::1]`.
- The keychain entry names the org **and** the API it was created for, so a config file that names another API (say, one planted through `EGOS_CONFIG_DIR` or `XDG_CONFIG_HOME`) finds no token to send.
- On macOS and Linux the CLI refuses a config file or directory that belongs to another user or that others can write.

Browser sign-in (`egos login` with OAuth, and `--device` for SSH sessions) comes in a later version.

In CI, skip the login and set `EGOS_TOKEN`:

```sh
EGOS_TOKEN=egos_pat_… egos games list --json
```

## Organizations

A token belongs to one organization. Log in once per org; the last one becomes current.

```sh
egos org list                 # * marks the current one
egos org use "Vault Rooms"    # by name or id
egos games list --org org-b   # one command in another org (not with EGOS_TOKEN: the token decides the org)
egos logout                   # forget the current org's token
```

## Commands

The API commands come from the API's OpenAPI spec (`x-egos-cli`):

| Command | What it does |
|---|---|
| `egos whoami` | You, your org, your role and the token's scopes |
| `egos games list` / `games get <gameId>` | Games |
| `egos flows get <gameId>` | A game's logic flow |
| `egos usages find <gameId>` | Where something is used in a game |
| `egos devices list` / `devices status <id>` | Devices and their status |
| `egos sessions list` / `sessions get <id>` | Game sessions |
| `egos bookings list` | Bookings, without contact details |
| `egos revenue summary` | Revenue totals |
| `egos media list <gameId>` | A game's media |

`egos <command> --help` lists each command's options. Lists show one page: add `--all` to follow every page, or `--cursor <c>` for the next one.

## Output

Tables by default; `--json` prints the API's answer as JSON, for scripts.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | OK |
| 1 | The command failed (not found, forbidden, rate limited, the API unreachable …) |
| 2 | A usage error (unknown command, bad option) |
| 4 | Not logged in, the token was refused, or it lacks a scope the command needs |

## Environment

| Variable | |
|---|---|
| `EGOS_TOKEN` | A token to use instead of the stored login |
| `EGOS_API_URL` | The API base URL for `EGOS_TOKEN` (default `https://studio.egos.games/api/v1`). Not used by `egos login`, and a stored login refuses one that names another API |
| `EGOS_CONFIG_DIR` | The config directory (default `%APPDATA%\egos` on Windows, else `$XDG_CONFIG_HOME/egos` or `~/.config/egos`) |
| `EGOS_CREDENTIAL_STORE` | `file` to keep tokens in the config directory instead of the keychain |

MIT licensed.
