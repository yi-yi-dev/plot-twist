# Llevar ComVisWeb a producción

El frontend se sirve con Apache en `http://IP-DEL-SERVIDOR/ComVisWeb/` y el backend corre como un ejecutable de .NET dentro de una sesión de `tmux`.

- Servidor: Ubuntu x64 con Apache, accesible por SSH.
- El sitio es `http` (no `https`).
- **Todo pasa por el puerto 80.** Apache sirve el frontend y reenvía al backend (que escucha solo en el propio servidor, en `127.0.0.1:5226`) dos rutas:
  - `/ComVisWeb/ws`: el WebSocket;
  - `/ComVisWeb/api`: la API HTTP (lobbies, datasets, estado).

  Así los clientes solo necesitan llegar al puerto 80, que es lo que casi cualquier red (la de la facultad incluida) deja pasar.
- El frontend arma las URLs del backend a partir de la dirección de la página, así que no hay que configurar ninguna IP.

## Puertos

| Puerto | Para qué | ¿Abierto hacia afuera? |
|---|---|---|
| `80` | Apache (frontend y proxy al backend) | Sí |
| `5226` | Backend | No: solo lo usa Apache desde el mismo servidor |

## 1. Compilar (en tu compu)

Desde la carpeta del proyecto (la que tiene `frontend/` y `backend/`).

Frontend:

```sh
cd frontend
npm install
npm run build        # genera frontend/dist/
cd ..
```

Backend, en modo self-contained (incluye .NET, así el servidor no necesita tenerlo instalado):

```sh
cd backend
rm -rf publish-server
dotnet publish -c Release -r linux-x64 --self-contained true -o publish-server
cd ..
```

## 2. Transferir al servidor

En el servidor (por SSH), borrar las versiones anteriores. Si la carpeta destino ya existe, `scp -r` copia adentro de ella en lugar de reemplazarla:

```sh
mkdir -p ~/ComVisWeb
rm -rf ~/ComVisWeb/frontend ~/ComVisWeb/backend
```

En tu compu, desde la carpeta del proyecto (fuera del SSH):

```sh
scp -r frontend/dist usuario@servidor:~/ComVisWeb/frontend
scp -r backend/publish-server usuario@servidor:~/ComVisWeb/backend
```

`usuario@servidor` es lo mismo que usás para conectarte por SSH. Si el SSH usa otro puerto, agregá `-P puerto`.

## 3. Frontend con Apache (en el servidor)

```sh
sudo rm -rf /var/www/html/ComVisWeb
sudo cp -r ~/ComVisWeb/frontend /var/www/html/ComVisWeb
sudo chown -R www-data:www-data /var/www/html/ComVisWeb
```

Queda en `http://IP-DEL-SERVIDOR/ComVisWeb/` (las mayúsculas importan).

### Proxy al backend (una sola vez)

La configuración es **aditiva y se limita a `/ComVisWeb/ws` y `/ComVisWeb/api`**: no toca los otros sitios que tenga cargados el Apache.

1. Ver la versión de Apache:

   ```sh
   apache2 -v
   ```

2. Habilitar los módulos (si ya estaban habilitados no pasa nada):

   ```sh
   sudo a2enmod proxy proxy_http proxy_wstunnel
   ```

3. Crear `/etc/apache2/conf-available/comvisweb.conf` con el bloque que corresponda a la versión del paso 1. **La versión importa**: cada bloque funciona solamente en su versión.

   **Apache 2.4.47 o más nuevo** (Ubuntu 22.04 en adelante):

   ```apache
   # PlotTwist (ComVisWeb): backend bajo /ComVisWeb/. Solo afecta estas dos rutas.
   ProxyPass        /ComVisWeb/ws  http://127.0.0.1:5226/ws  upgrade=websocket timeout=3600
   ProxyPass        /ComVisWeb/api http://127.0.0.1:5226/api timeout=300
   ProxyPassReverse /ComVisWeb/api http://127.0.0.1:5226/api
   ```

   **Apache anterior a 2.4.47** (por ejemplo, el 2.4.29 de Ubuntu 18.04, que es el que tiene hoy el servidor):

   ```apache
   # PlotTwist (ComVisWeb): backend bajo /ComVisWeb/. Solo afecta estas dos rutas.
   ProxyPass        /ComVisWeb/ws  ws://127.0.0.1:5226/ws    timeout=3600
   ProxyPass        /ComVisWeb/api http://127.0.0.1:5226/api timeout=300
   ProxyPassReverse /ComVisWeb/api http://127.0.0.1:5226/api
   ```

   > **Ojo:** en un Apache viejo, `configtest` rechaza `upgrade=websocket`. **No alcanza con borrar esa opción del primer bloque.** Con `http://` y sin ella, Apache reenvía el WebSocket como un GET común, el backend responde `404` y el navegador no se conecta nunca (código `1006`). La API sigue andando, así que la página carga, pero los cambios no se comparten. En un Apache viejo hay que usar el segundo bloque, con `ws://`.

   `timeout=3600` es para que Apache no corte un WebSocket sin tráfico a los pocos minutos. El backend además manda un ping cada 2 minutos.

4. Activarlo, verificar la sintaxis y recargar (`reload` no corta los otros sitios):

   ```sh
   sudo a2enconf comvisweb
   sudo apache2ctl configtest
   sudo systemctl reload apache2
   ```

5. Probar desde cualquier máquina: `http://IP-DEL-SERVIDOR/ComVisWeb/api/health` tiene que devolver un JSON con `"status":"ok"`.

6. Probar el WebSocket a través de Apache (en el servidor):

   ```sh
   curl -sS -i -N --http1.1 -m4 -H "Connection: Upgrade" -H "Upgrade: websocket" -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" "http://127.0.0.1/ComVisWeb/ws?lobby=ZZZZZZ&cid=diag" | head -8
   ```

   - Está bien si devuelve `HTTP/1.1 101 Switching Protocols` (seguido de "Lobby not found", porque ese lobby no existe).
   - Si devuelve `404`, el proxy no está haciendo el upgrade: revisar el bloque del paso 3 y que `proxy_wstunnel` esté habilitado (`sudo apache2ctl -M | grep proxy`).
   - Para descartar el backend, probar lo mismo directo contra `http://127.0.0.1:5226/ws?...`.

Para deshacerlo: `sudo a2disconf comvisweb && sudo systemctl reload apache2`.

## 4. Backend con tmux (en el servidor)

Instalar tmux si no está (`tmux -V` para comprobarlo):

```sh
sudo apt install tmux
```

Crear la sesión `comvisweb` y levantar el backend adentro:

```sh
tmux new -s comvisweb
cd ~/ComVisWeb/backend
chmod +x plot-twist-back-end
PlotTwist__BindAddress=127.0.0.1 ./plot-twist-back-end
```

Tiene que aparecer `PlotTwist backend ... listening on 127.0.0.1:5226`.
- `PlotTwist__BindAddress=127.0.0.1` hace que el backend solo acepte conexiones del propio servidor (las de Apache).

Para salir de la sesión sin cortar el backend, apretá `Ctrl+b`, soltá, y después `d`. Ya podés cerrar el SSH.

## Retomar la sesión

| Qué | Comando |
|---|---|
| Ver las sesiones abiertas | `tmux ls` |
| Volver a la sesión (ver logs, parar el backend) | `tmux attach -t comvisweb` |
| Salir de nuevo sin cortar nada | `Ctrl+b`, después `d` |
| Parar el backend (estando adentro) | `Ctrl+c` |
| Cerrar la sesión (con el backend parado) | `exit` |

Si el servidor se reinicia, la sesión desaparece y hay que repetir el paso 4.

## Actualizar a una versión nueva

1. Compilar de nuevo (paso 1).
2. En el servidor, parar el backend: `tmux attach -t comvisweb`, después `Ctrl+c`.
3. Transferir (paso 2) y copiar el frontend a Apache (paso 3).
4. Levantar el backend otra vez en la misma sesión: `cd ~/ComVisWeb/backend && chmod +x plot-twist-back-end && PlotTwist__BindAddress=127.0.0.1 ./plot-twist-back-end`, y salir con `Ctrl+b`, `d`.

Después de actualizar el frontend, recargá la página en el navegador.

Los lobbies viven en memoria: al reiniciar el backend se pierden, y quien estaba adentro vuelve a la pantalla de entrada con un aviso.

## Diagnosticar problemas de red

- **Log:** la salida de consola del backend, dentro de la sesión de tmux (`tmux attach -t comvisweb`): conexiones y desconexiones de WebSockets y mensajes inválidos. Con systemd queda en `journalctl -u comvisweb`.
- **La página carga pero no conecta** (en la consola del navegador, F12, el WebSocket falla; en `/var/log/apache2/access.log` aparece `GET /ComVisWeb/ws... 404` en `/var/log/apache2/access.log`): Apache no está reenviando el WebSocket. Ver el paso 6 de la sección 3.
- **Estado:** `http://IP-DEL-SERVIDOR/ComVisWeb/api/health` (cantidad de lobbies y de clientes conectados).

## Opcional: systemd en lugar de tmux

Con un servicio de systemd el backend arranca solo cuando el servidor se reinicia y se vuelve a levantar si se cae. Crear `/etc/systemd/system/comvisweb.service`, reemplazando `USUARIO`:

```ini
[Unit]
Description=PlotTwist (ComVisWeb) backend
After=network.target

[Service]
User=USUARIO
WorkingDirectory=/home/USUARIO/ComVisWeb/backend
ExecStart=/home/USUARIO/ComVisWeb/backend/plot-twist-back-end
Environment=PlotTwist__BindAddress=127.0.0.1
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now comvisweb
systemctl status comvisweb          # estado
journalctl -u comvisweb -f          # salida de consola
sudo systemctl restart comvisweb    # después de copiar una versión nueva
```
