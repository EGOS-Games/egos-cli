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

The token is checked with the API and stored in the OS keychain (Keychain on macOS, Credential Manager on Windows, the Secret Service on Linux). Where there is no keychain, it goes in `credentials.json` in the config directory, readable by you only (mode 0600). Set `EGOS_CREDENTIAL_STORE=file` to always use the file.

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
egos games list --org org-b   # one command in another org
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
| `EGOS_API_URL` | The API base URL (default `https://studio.egos.games/api/v1`) |
| `EGOS_CONFIG_DIR` | The config directory (default `%APPDATA%\egos` on Windows, else `$XDG_CONFIG_HOME/egos` or `~/.config/egos`) |
| `EGOS_CREDENTIAL_STORE` | `file` to keep tokens in the config directory instead of the keychain |

MIT licensed.
