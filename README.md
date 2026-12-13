# Conversor de Audio

Convierte y comprime audio (y saca el sonido de vídeos), y monta videoclips en MP4, directamente en el navegador.
**Los archivos no se suben a ningún sitio**: todo ocurre en tu ordenador o en tu móvil.

**Usarlo:** https://vadid67.github.io/conversor-audio/

- Convierte a MP3, M4A, Opus, OGG, FLAC, WAV, ALAC, AIFF, WebM, AAC, M4R, WMA, AC3 y MP2.
- Todos los ajustes: tasa de bits, frecuencia, canales, recorte, silencios, velocidad, tono, volumen, etiquetas y carátula.
- Comprime por calidad, a un tamaño en MB o a un porcentaje.
- **Videoclip**: une tu canción con un vídeo o con una foto y descarga un MP4, tal como está, horizontal (YouTube),
  vertical (TikTok, Reels) o cuadrado (Instagram).
- Funciona sin conexión una vez cargada la página. El motor es [ffmpeg](https://ffmpeg.org) compilado a WebAssembly.

La primera vez descarga unos 13 MB (incluye el motor de conversión).

Cambiar la forma de un vídeo obliga a rehacer la imagen y va despacio: en un ordenador, unos 3 minutos por cada minuto
de vídeo en HD, y más en el móvil.

## Código fuente

Está en la carpeta [`codigo/`](codigo/). El `index.html` de la raíz es la aplicación ya montada en un solo archivo, la
que sirve la web.

Con [Node.js](https://nodejs.org) instalado:

```sh
cd codigo
npm ci
npm test
npm run unico
```

El último paso crea `Conversor de Audio.html`. Para publicar una versión nueva, se copia sobre el `index.html` de la raíz.

## Componentes de terceros

- FFmpeg compilado a WebAssembly (`@ffmpeg/core`, con x264): GPL-2.0-or-later.
  Código: [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm), [FFmpeg](https://ffmpeg.org) y
  [x264](https://www.videolan.org/developers/x264.html).
- `@ffmpeg/ffmpeg` y `@ffmpeg/util`: MIT.
- [React](https://react.dev): MIT.
