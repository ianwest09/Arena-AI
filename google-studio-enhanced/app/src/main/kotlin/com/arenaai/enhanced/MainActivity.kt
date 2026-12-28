package com.arenaai.enhanced

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.webkit.*
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject
import java.io.File
import java.util.Base64

/**
 * ArenaAI — Enhanced
 *
 * A WebView shell that serves a self-contained web app (Google AI Studio look/feel,
 * enhanced) from the APK's assets via WebViewAssetLoader over https://appassets.android.com.
 * The web layer does all UI; Kotlin handles WebView setup, navigation lock-in,
 * file uploads (plugin import), saving/sharing media, and the native bridge.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader

    // Callback target used when the web layer asks for a plugin file from device storage.
    private var pluginFileCallback: ((Boolean, String) -> Unit)? = null

    private val pluginPicker =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
            if (uri != null) {
                try {
                    val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                        ?: error("Could not read file")
                    val b64 = Base64.getEncoder().encodeToString(bytes)
                    pluginFileCallback?.invoke(true, b64)
                } catch (e: Exception) {
                    pluginFileCallback?.invoke(false, e.message ?: "read error")
                }
            } else {
                pluginFileCallback?.invoke(false, "no file selected")
            }
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this)
        setContentView(webView)

        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.settings.cacheMode = WebSettings.LOAD_DEFAULT
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.settings.blockNetworkImage = false
        webView.settings.loadWithOverviewMode = true
        webView.settings.useWideViewPort = true
        webView.settings.textZoom = 100

        webView.addJavascriptInterface(Bridge(), "AndroidBridge")

        // Navigation lock-in: only the app's own asset origin may load.
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                return !url.startsWith("https://appassets.androidplatform.net") &&
                    !url.startsWith("file:///android_asset")
            }

            // Serve the app's assets over the appassets.androidplatform.net origin.
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                webView.post { webView.evaluateJavascript("window.__setNavLoading && window.__setNavLoading(true)", null) }
            }

            override fun onPageFinished(view: WebView, url: String?) {
                webView.post { webView.evaluateJavascript("window.__setNavLoading && window.__setNavLoading(false)", null) }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                webView.post {
                    webView.evaluateJavascript(
                        "window.__setProgress && window.__setProgress($newProgress)", null
                    )
                }
            }
        }

        webView.loadUrl("https://appassets.androidplatform.net/index.html")
    }

    @Suppress("unused")
    override fun onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    /** Native bridge exposed to the web layer as window.AndroidBridge. */
    private inner class Bridge {

        @Suppress("unused")
        fun saveImage(dataUrl: String, filename: String): String {
            return try {
                // dataUrl like "data:image/png;base64,...."
                val prefix = "data:"
                val comma = dataUrl.indexOf(',')
                if (!dataUrl.startsWith(prefix) || comma < 0) {
                    return "error: invalid data url"
                }
                val mime = dataUrl.substring(prefix.length, comma).substringBefore(';')
                val b64 = dataUrl.substring(comma + 1)
                val bytes = Base64.getDecoder().decode(b64)

                val savedUri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = android.content.ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
                        put(MediaStore.MediaColumns.MIME_TYPE, mime)
                        put(
                            MediaStore.MediaColumns.RELATIVE_PATH,
                            Environment.DIRECTORY_DOWNLOADS
                        )
                    }
                    val resolver = contentResolver
                    resolver.insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
                } else {
                    // 26-28: write into the public Downloads folder.
                    if (ContextCompat.checkSelfPermission(
                            this@MainActivity, Manifest.permission.WRITE_EXTERNAL_STORAGE
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE),
                            1001
                        )
                        return "error: storage permission needed, retry after granting"
                    }
                    val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    dir.mkdirs()
                    val f = File(dir, filename)
                    f.writeBytes(bytes)
                    Uri.fromFile(f)
                }
                "ok:$savedUri"
            } catch (e: Exception) {
                "error:${e.message}"
            }
        }

        /** Generic file save from a data URL (used for JSON exports and downloads). */
        @Suppress("unused")
        fun saveFile(dataUrl: String, filename: String): String {
            return try {
                val comma = dataUrl.indexOf(',')
                if (!dataUrl.startsWith("data:") || comma < 0) return "error: invalid data url"
                val mime = dataUrl.substring(5, comma).substringBefore(';')
                val bytes = Base64.getDecoder().decode(dataUrl.substring(comma + 1))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = android.content.ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
                        put(MediaStore.MediaColumns.MIME_TYPE, mime.ifEmpty { "application/octet-stream" })
                        put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    val uri = contentResolver.insert(
                        MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values
                    )
                    if (uri != null) "ok:$uri" else "error:could not save"
                } else {
                    if (ContextCompat.checkSelfPermission(
                            this@MainActivity, Manifest.permission.WRITE_EXTERNAL_STORAGE
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE),
                            1001
                        )
                        return "error: storage permission needed, retry after granting"
                    }
                    val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    dir.mkdirs()
                    File(dir, filename).writeBytes(bytes)
                    "ok"
                }
            } catch (e: Exception) {
                "error:${e.message}"
            }
        }

        @Suppress("unused")
        fun shareText(text: String): String {
            try {
                val intent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                startActivity(Intent.createChooser(intent, "Share via"))
                return "ok"
            } catch (e: Exception) {
                return "error:${e.message}"
            }
        }

        @Suppress("unused")
        fun shareImage(dataUrl: String, filename: String): String {
            return try {
                val comma = dataUrl.indexOf(',')
                if (comma < 0) return "error: invalid data url"
                val mime = dataUrl.substring(5, comma).substringBefore(';')
                val bytes = Base64.getDecoder().decode(dataUrl.substring(comma + 1))
                val values = android.content.ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
                    put(MediaStore.MediaColumns.MIME_TYPE, mime)
                    put(
                        MediaStore.MediaColumns.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS
                    )
                }
                val uri = contentResolver.insert(
                    MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values
                )
                if (uri != null) {
                    val intent = Intent(Intent.ACTION_SEND).apply {
                        type = mime
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    startActivity(Intent.createChooser(intent, "Share image"))
                }
                "ok"
            } catch (e: Exception) {
                "error:${e.message}"
            }
        }

        /** Opens the system file picker; the result is delivered to window.__arenaPickPlugin. */
        @Suppress("unused")
        fun pickPluginFile(): String {
            try {
                pluginPicker.launch(arrayOf("*/*"))
                return "ok"
            } catch (e: Exception) {
                return "error:${e.message}"
            }
        }

        @Suppress("unused")
        fun openUrl(url: String): String {
            try {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
            } catch (e: Exception) {
                return "error:${e.message}"
            }
            return "ok"
        }

        @Suppress("unused")
        fun toast(message: String): String {
            webView.post {
                // Simple in-app toast via JS (no Android toast keeps it web-driven).
                webView.evaluateJavascript(
                    "window.__toast && window.__toast(${JSONObject.quote(message)})", null
                )
            }
            return "ok"
        }

        @Suppress("unused")
        fun getAppInfo(): String {
            return JSONObject().apply {
                put("name", "ArenaAI — Enhanced")
                put("version", "1.0.0")
                put("sdk", Build.VERSION.SDK_INT)
                put("model", Build.MODEL ?: "Android")
            }.toString()
        }
    }

    @Suppress("unused")
    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
        webView.post {
            webView.evaluateJavascript(
                "window.__storagePerm && window.__storagePerm($granted)", null
            )
        }
    }
}
