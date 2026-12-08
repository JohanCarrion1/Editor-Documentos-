package io.editor.documentos;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public final class MainActivity extends Activity {
    private static final int IMPORT = 40;
    private static final int EXPORT = 41;
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private WebView view;
    private ValueCallback<Uri[]> picker;
    private File pending;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null && state.containsKey("export")) pending = new File(state.getString("export"));
        view = new WebView(this);
        setContentView(view);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.getSettings().setAllowFileAccess(false);
        view.addJavascriptInterface(new Documents(), "DocumentsAndroid");
        view.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView web, WebResourceRequest request) {
                WebResourceResponse response = loader.shouldInterceptRequest(request.getUrl());
                String path = request.getUrl().getPath();
                if (response != null && path != null) {
                    if (path.endsWith(".mjs") || path.endsWith(".js")) response.setMimeType("application/javascript");
                    if (path.endsWith(".wasm")) response.setMimeType("application/wasm");
                }
                return response;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
                return true;
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView web, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = callback;
                try {
                    startActivityForResult(params.createIntent(), IMPORT);
                } catch (android.content.ActivityNotFoundException error) {
                    picker.onReceiveValue(null);
                    picker = null;
                    notice("El selector de archivos no está disponible.");
                }
                return true;
            }
        });
        view.loadUrl("https://appassets.androidplatform.net/assets/index.html");
    }

    @Override protected void onPause() {
        if (view != null) view.evaluateJavascript("window.flushEditorDraft?.()", null);
        super.onPause();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        if (pending != null) state.putString("export", pending.getAbsolutePath());
        super.onSaveInstanceState(state);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == IMPORT && picker != null) {
            Uri[] selected = null;
            if (result == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null) {
                    selected = new Uri[clip.getItemCount()];
                    for (int i = 0; i < selected.length; i++) selected[i] = clip.getItemAt(i).getUri();
                } else if (data.getData() != null) selected = new Uri[] { data.getData() };
            }
            picker.onReceiveValue(selected);
            picker = null;
        }
        if (request == EXPORT && pending != null) {
            File export = pending;
            pending = null;
            if (result == RESULT_OK && data != null && data.getData() != null) {
                files.execute(() -> {
                    try (OutputStream target = getContentResolver().openOutputStream(data.getData(), "w")) {
                        if (target == null) throw new IOException();
                        copy(export, target);
                        notice("Archivo guardado");
                    } catch (IOException | SecurityException error) {
                        notice("No se pudo guardar el archivo");
                    } finally {
                        export.delete();
                    }
                });
            } else {
                export.delete();
            }
        }
    }

    private void copy(File source, OutputStream output) throws IOException {
        try (java.io.InputStream input = new java.io.FileInputStream(source)) {
            byte[] buffer = new byte[65536];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
        }
    }

    private void notice(String message) {
        runOnUiThread(() -> Toast.makeText(this, message, Toast.LENGTH_SHORT).show());
    }

    private final class Documents {
        @JavascriptInterface public void exportFile(String name, String mime, String encoded, String action) {
            files.execute(() -> {
                try {
                    File dir = new File(getCacheDir(), "exports");
                    if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
                    File folder = java.nio.file.Files.createTempDirectory(dir.toPath(), "doc-").toFile();
                    File file = new File(folder, name.replaceAll("[^\\p{L}\\p{N} ._()-]", "_").replaceFirst("^\\.+", "_"));
                    try (FileOutputStream output = new FileOutputStream(file)) {
                        output.write(Base64.decode(encoded, Base64.DEFAULT));
                    }
                    runOnUiThread(() -> {
                        try {
                            if ("print".equals(action)) {
                                print(file);
                            } else if ("share".equals(action)) {
                                Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".files", file);
                                Intent share = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri);
                                share.setClipData(ClipData.newRawUri(name, uri));
                                share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                startActivity(Intent.createChooser(share, "Compartir archivo"));
                            } else if (pending == null) {
                                pending = file;
                                Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                                        .setType(mime).putExtra(Intent.EXTRA_TITLE, file.getName());
                                startActivityForResult(save, EXPORT);
                            } else {
                                file.delete();
                                notice("Termina de guardar el archivo anterior");
                            }
                        } catch (RuntimeException error) {
                            if (file.equals(pending)) pending = null;
                            file.delete();
                            notice("La acción no está disponible");
                        }
                    });
                } catch (IOException | IllegalArgumentException error) {
                    notice("No se pudo preparar el archivo");
                }
            });
        }
    }

    private void print(File file) {
        PrintManager manager = getSystemService(PrintManager.class);
        manager.print(file.getName(), new PrintDocumentAdapter() {
            @Override public void onLayout(android.print.PrintAttributes oldAttributes,
                    android.print.PrintAttributes newAttributes, CancellationSignal signal,
                    LayoutResultCallback callback, Bundle extras) {
                if (signal.isCanceled()) callback.onLayoutCancelled();
                else callback.onLayoutFinished(new PrintDocumentInfo.Builder(file.getName())
                        .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build(), true);
            }
            @Override public void onWrite(PageRange[] pages, ParcelFileDescriptor destination,
                    CancellationSignal signal, WriteResultCallback callback) {
                files.execute(() -> {
                    try (OutputStream output = new ParcelFileDescriptor.AutoCloseOutputStream(destination)) {
                        if (!signal.isCanceled()) copy(file, output);
                    } catch (IOException error) {
                        callback.onWriteFailed("No se pudo enviar el PDF a la impresora");
                        return;
                    }
                    if (signal.isCanceled()) callback.onWriteCancelled();
                    else callback.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
                });
            }
        }, null);
    }
}
