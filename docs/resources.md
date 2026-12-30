# Provisioned resources

The **Resources** page (`/resources`) runs shared Docker services on the Previa host — Redis, Postgres, or anything you can express as an image, a Dockerfile, or a compose file. Host ports are published on **`127.0.0.1` only**; preview instances connect through `127.0.0.1` and that published port.

## Register

Admins create a resource with:

- **Image** — e.g. `redis:7-alpine`, plus container ports (Redis defaults to `6379`)
- **Dockerfile** — pasted into the form; Previa builds and runs it
- **Compose** — pasted `docker-compose.yml`; Previa rewrites published ports so they do not collide with other previews

Optional **container env** is passed to the process (`REDIS_PASSWORD`, `POSTGRES_PASSWORD`, …). Check **Start after creating** to pull/build immediately.

## Status, logs, env

The list and detail pages follow the Instances layout:

| Status | Meaning |
| ------ | ------- |
| `starting` | Pull/build/run in progress |
| `running` | Container (or compose project) is up |
| `paused` | Stopped; the record stays |
| `error` | Last start failed; see the error on the detail page |

Operators can **Start** / **Stop**. Admins can edit env and **Remove**. Logs are `docker logs` (or `docker compose logs`).

## Connection env

After a successful start, Previa allocates a free host port per container port and builds a `.env` block to copy into a project or instance:

```
REDIS_SHARED_HOST=127.0.0.1
REDIS_SHARED_PORT=16379
REDIS_PASSWORD=…
```

The prefix is the resource slug in `SCREAMING_SNAKE_CASE`. Runtime env vars are included so passwords travel with the host/port.

Apply env changes with **Save env** and then **Stop** / **Start**.

## External domain

Admins can **Assign external domain** on a running resource. A warning asks you to confirm the service is protected with authentication before it is reachable from outside. The API enforces the same confirmation: `POST /resources/:id/public` requires `"authConfirmed": true`.

Previa writes `locations/resources/{host}/{slug}.location` (under `PREVIA_LOCATIONS_DIR`, default `~/previa/locations`) and reloads nginx. The file proxies the chosen container port on `127.0.0.1`, including WebSocket upgrade headers (MQTT over WebSocket, for example Mosquitto on `9001`). Native TCP (MQTT `1883`, Redis, Postgres) is not exposed by this HTTP location.

Point DNS for the hostname at this machine and add an nginx `server { }` whose `server_name` is that host:

```nginx
server {
    server_name mqtt.example.com;
    include /home/you/previa/locations/resources/mqtt.example.com/*.location;
    listen 80;
}
```

Each hostname has its own folder, so a server only exposes the resources assigned to it, and several resources can share a hostname on different paths. If the hostname is shared with other sites, such as the dashboard, use a path such as `/resources/mqtt`, because `/` collides with the existing `location /`.

The path prefix is removed before the request reaches the resource: with `/mqtt`, `/mqtt` arrives as `/` and `/mqtt/x` as `/x`.

After the first assign, `previa setup nginx` is unchanged for preview instances; resource domains need their own include.

**Remove domain** deletes the location file and reloads nginx. Removing the resource does the same. If `nginx -t` or the reload fails, Previa restores the previous files, keeps the saved domain as it was, and shows the error.

## Cluster

The hub lists resources from connected nodes. Start/stop/remove on a remote node require a write-scoped cluster key. Creating and editing env is local to the node that owns the resource.

[← Back to README](../README.md)
