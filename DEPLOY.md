# Llevar ComVisWeb a producción

El frontend se sirve con Apache en `http://IP-DEL-SERVIDOR/ComVisWeb/` y el backend corre como un ejecutable de .NET dentro de una sesión de `tmux`.

- Servidor: Ubuntu x64 con Apache, accesible por SSH.
- El sitio es `http` (no `https`): el frontend se conecta al backend por `ws://` en el puerto `5226`.
- El frontend usa la IP o el dominio con el que se abrió la página (`window.location.hostname`), así que no hay que configurar ninguna IP.

## Puertos

| Puerto | Para qué |
|---|---|
| `80` | Apache (frontend) |
| `5226` | Backend (WebSocket) |

Los dos tienen que estar abiertos en el firewall del servidor y, si corresponde, redirigidos en el router.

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

Queda en `http://IP-DEL-SERVIDOR/ComVisWeb/` (las mayúsculas importan). No hace falta configurar Apache: el build usa rutas relativas.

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
./plot-twist-back-end
```

Tiene que aparecer `Now listening on: http://0.0.0.0:5226`.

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
4. Levantar el backend otra vez en la misma sesión: `cd ~/ComVisWeb/backend && chmod +x plot-twist-back-end && ./plot-twist-back-end`, y salir con `Ctrl+b`, `d`.

Después de actualizar el frontend, recargá la página en el navegador.
