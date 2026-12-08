# Editor de Documentos

Editor PDF en español para Android. El procesamiento de documentos, el OCR y el cifrado se realizan en el dispositivo. Los archivos se abren con el selector de Android y se guardan como copias.

## Instalar

Abre [APK Android en GitHub Actions](https://github.com/JohanCarrion1/Editor-Documentos-/actions/workflows/android.yml), selecciona una ejecución exitosa y descarga **Editor-Documentos-Android** desde **Artifacts**. Extrae el ZIP y abre `Editor-Documentos-Android.apk` en Android 8 o posterior. Los artefactos instalables desde la versión 1.7.0 usan el certificado fijo del proyecto. Las compilaciones de depuración anteriores requieren una última reinstalación. Guarda fuera de la app los documentos que quieras conservar antes de desinstalarlas.

## Abrir y crear archivos

**Abrir archivo** permite elegir un PDF, DOCX, XLSX, PPTX, CSV, TSV, TXT, Markdown, JSON, LOG, JPG, PNG o WebP. **Crear** ofrece PDF, Word, Excel, PowerPoint, TXT, Markdown y CSV, así como convertir imágenes a PDF. El procesamiento y la edición se realizan en el dispositivo.

| Formato | Opciones |
| --- | --- |
| PDF | Crear en blanco, con texto o con imágenes, más las herramientas de edición del visor. Puedes insertar páginas de otro PDF y duplicar la página actual desde Organizar. |
| Word | Editar párrafos existentes, añadir párrafos con título, negrita o cursiva e insertar imágenes. |
| Excel | Editar celdas y fórmulas, navegar a una celda por referencia y añadir hojas. Excel calcula los resultados al abrir la copia. |
| PowerPoint | Editar el texto de diapositivas, añadir diapositivas, cuadros de texto e imágenes. |
| CSV y TSV | Editar celdas y guardar con el delimitador detectado. |
| TXT, Markdown, JSON y LOG | Editar el contenido como texto. |
| JPG, PNG y WebP | Ver imágenes y convertirlas a PDF. |

Word y PowerPoint muestran una vista simplificada. Los estilos y elementos existentes se conservan en el archivo editado. Para ver la composición de las páginas o diapositivas, abre la copia guardada en una aplicación de Office. La app admite los formatos de Office modernos sin contraseña. La edición de los formatos binarios antiguos DOC, XLS y PPT, las macros y la edición del diseño visual quedan fuera de esta versión.

## Edición directa y autoguardado

En PDF, elige **Editar texto existente** y toca un fragmento resaltado para escribir sobre la página. Pulsa **Listo** para aplicar el texto al PDF. Mientras escribes, el campo queda registrado como borrador y se recupera al reabrir el documento desde la biblioteca. Edita párrafos de Word, bloques de PowerPoint y celdas de Excel o CSV en la pantalla del archivo.

Los cambios se guardan en la biblioteca del dispositivo. El original del selector de archivos se conserva y **Guardar** exporta una copia. Desde el visor o el editor de archivos puedes crear un punto de restauración. El menú del archivo en la biblioteca permite volver al original o al punto guardado. Los PDF desbloqueados con contraseña se editan en memoria y requieren exportar una copia manualmente. La aplicación indica si un borrador supera el espacio local disponible.

## Biblioteca local

Recientes guarda una copia local de los archivos abiertos o creados. Puedes buscar por nombre, marcar favoritos o quitar una copia desde sus opciones. Para conservar una edición como archivo en Android, usa **Guardar**. La biblioteca admite hasta 15 documentos y 64 MB, con un límite de 32 MB por archivo.

## Procesamiento por lotes

Desde **+ → Procesar por lotes**, selecciona varios PDF y combina marca de agua, numeración y giro de páginas. Guarda los resultados juntos en un ZIP. Se procesan localmente hasta 20 archivos y 32 MB por lote. La aplicación indica qué archivos se pudieron procesar y cuáles requieren revisión.

En el visor, **Más** también permite marcar, numerar o recortar el documento abierto. El recorte cambia el área visible. Usa la herramienta de censura para eliminar información de una copia.

## Herramientas

- Visor con navegación táctil, zoom y búsqueda de texto.
- Tocar y editar fragmentos de texto, detectar texto de escaneos con OCR, añadir texto, sustituir un área, resaltar, dibujar, insertar imágenes, sellar y comentar.
- Crear PDFs de texto o imágenes, combinar archivos, extraer, reordenar, girar, insertar y eliminar páginas.
- Reconocer texto en español e inglés, exportarlo y añadir una capa de búsqueda con OCR.
- Exportar PDF, texto o PNG, compartir e imprimir desde Android.
- Añadir y rellenar campos de texto y trazar una firma manuscrita o aplicar una firma digital con un certificado RSA PKCS#12.
- Proteger con contraseña, censurar zonas, optimizar o rasterizar para reducir tamaño.
- Comparar el texto por página, medir distancias y configurar título, autor e idioma.
- Consultar pasajes del documento y generar un resumen extractivo local.

La edición por toque reconstruye la página afectada como imagen con una capa de texto buscable. La fuente y el fondo del fragmento pueden variar. La sustitución manual de un área rasteriza la página afectada. La censura reconstruye la copia desde imágenes de las páginas y elimina su contenido interactivo. Las consultas y el resumen se basan en el texto del PDF. La firma manuscrita es una anotación gráfica. La compilación actual cubre Android y quedan pendientes las solicitudes remotas con seguimiento, IA generativa, comprobaciones de estándares PDF, producción de impresión avanzada, medios interactivos, etiquetado de accesibilidad, índices incrustados y automatizaciones avanzadas.

## Compilar

Requiere Node.js 22, JDK 17, Gradle 8.11.1 y Android SDK 35.

```sh
npm ci
npm run build
gradle :app:assembleDebug :app:lintDebug
```

`npm run dev` abre la interfaz en el navegador. La instalación Android habilita el selector nativo para guardar, la hoja de compartir de Android y el servicio de impresión.

## Firma de actualizaciones Android

El flujo de GitHub Actions firma con el mismo certificado cuando están configurados `ANDROID_KEYSTORE_BASE64` y `ANDROID_KEYSTORE_PASSWORD` en los secretos del repositorio. El archivo PKCS#12 debe contener el alias `editor`. Protege el almacén y su contraseña fuera del código. El certificado público esperado está en `scripts/android-cert.sha256`.

Si no hay secretos, el flujo genera un APK interno sin firma. El mantenedor que custodia la clave puede firmarlo con `scripts/stage-signed-apk.sh`. El script prepara solo el binario firmado en un commit auxiliar fuera de la rama principal y crea la etiqueta `apk-<versión>` para publicarlo como artefacto de Actions. Actions comprueba el certificado antes de publicar el APK instalable.
