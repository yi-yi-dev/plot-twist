# Deploy en el server

El frontend se sirve con Apache en `http://IP-DEL-SERVIDOR/ComVisWeb/` y el backend corre como un ejecutable de .NET dentro de una sesión de `tmux`.

- **Todo pasa por el puerto 80.** Apache sirve el frontend y reenvía al backend (que escucha solo en el propio servidor, en `127.0.0.1:5226`) dos rutas:
  - `/ComVisWeb/ws`: el WebSocket;
  - `/ComVisWeb/api`: la API HTTP (lobbies, datasets, estado).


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


## 3. Frontend con Apache

```sh
sudo rm -rf /var/www/html/ComVisWeb
sudo cp -r ~/ComVisWeb/frontend /var/www/html/ComVisWeb
sudo chown -R www-data:www-data /var/www/html/ComVisWeb
```

Queda en `http://URL/ComVisWeb/` (las mayúsculas importan).

### Proxy al backend (una sola vez)

1. Habilitar los módulos (si ya estaban habilitados no pasa nada):

   ```sh
   sudo a2enmod proxy proxy_http proxy_wstunnel
   ```
2. Crear `/etc/apache2/conf-available/comvisweb.conf` con:

   ```apache
   # PlotTwist (ComVisWeb): backend bajo /ComVisWeb/. Solo afecta estas dos rutas.
   ProxyPass        /ComVisWeb/ws  ws://127.0.0.1:5226/ws    timeout=3600
   ProxyPass        /ComVisWeb/api http://127.0.0.1:5226/api timeout=300
   ProxyPassReverse /ComVisWeb/api http://127.0.0.1:5226/api
   ```


3. Activarlo, verificar la sintaxis y recargar:

   ```sh
   sudo a2enconf comvisweb
   sudo apache2ctl configtest
   sudo systemctl reload apache2
   ```

4. Probar desde cualquier máquina: `http://URL/ComVisWeb/api/health` tiene que devolver un JSON con `"status":"ok"`.


## 4. Backend con tmux (en el servidor)

Crear la sesión `comvisweb` y levantar el backend adentro:

```sh
tmux new -s comvisweb
cd ~/ComVisWeb/backend
chmod +x plot-twist-back-end
PlotTwist__BindAddress=127.0.0.1 ./plot-twist-back-end
```

Tiene que aparecer `Now listening on: http://127.0.0.1:5226`.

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
