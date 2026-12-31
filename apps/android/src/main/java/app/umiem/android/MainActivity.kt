package app.umiem.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import android.view.ViewStructure
import android.view.WindowInsets
import android.webkit.RenderProcessGoneDetail
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.window.OnBackInvokedDispatcher

/**
 * Cienka powłoka: pokazuje serwer Umiem! w systemowym WebView (nie w Chrome),
 * żeby Family Link musiał odblokować tylko tę aplikację. Cała logika zostaje na serwerze.
 */
class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var home: Uri
    private var pendingMicRequest: PermissionRequest? = null
    // Martwego WebView wolno już tylko odpiąć i zniszczyć (onDestroy).
    private var rendererGone = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        home = Uri.parse(getString(R.string.umiem_url))

        webView = KidWebView(this)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // Kid UI odtwarza nagrania po wydaniu zadania, nie tylko po dotknięciu.
            mediaPlaybackRequiresUserGesture = false
        }
        webView.webViewClient = UmiemClient()
        webView.webChromeClient = MicClient()

        // Padding na samym WebView bywa ignorowany przez Chromium, więc odsuwamy kontener.
        val root = FrameLayout(this).apply { addView(webView) }
        // API 30+: zawsze edge-to-edge (35+ i tak to wymusza), treść odsunięta o paski, wycięcie i klawiaturę.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            root.setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime(),
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsets.CONSUMED
            }
        }
        setContentView(root)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { goBack() }
        }

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(home.toString())
        }
    }

    private fun goBack() {
        if (webView.canGoBack()) webView.goBack() else finish()
    }

    // Android 10–15 (bez enableOnBackInvokedCallback w manifeście); 16+ woła OnBackInvokedCallback z onCreate.
    @SuppressLint("GestureBackNavigation")
    @Deprecated("Android < 13; nowsze wołają OnBackInvokedCallback")
    override fun onBackPressed() = goBack()

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!rendererGone) webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        if (!rendererGone) webView.onResume()
    }

    override fun onPause() {
        super.onPause()
        if (!rendererGone) webView.onPause() // w tle bez odtwarzania i timerów strony
        CookieManager.getInstance().flush() // sesja rodzica i wybór profilu przeżywają zabicie procesu
    }

    override fun onDestroy() {
        pendingMicRequest?.deny()
        pendingMicRequest = null
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (requestCode != MIC_REQUEST) return
        val request = pendingMicRequest ?: return
        pendingMicRequest = null
        // Odmowa nie blokuje nauki: Kid UI przechodzi na tryb bez mikrofonu.
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        } else {
            request.deny()
        }
    }

    private fun isUmiem(uri: Uri) = uri.scheme == "https" && uri.authority == home.authority

    private inner class UmiemClient : WebViewClient() {
        // Dziecko nie wychodzi z aplikacji na obce strony; linki poza serwerem Umiem! są ignorowane.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !isUmiem(request.url)

        // Druga siatka: POST formularza i inne nawigacje omijają shouldOverrideUrlLoading.
        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            val uri = Uri.parse(url)
            if (isUmiem(uri) || uri.scheme == "about" || uri.scheme == "data") return // about:/data: = strona błędu
            view.stopLoading()
            view.loadUrl(home.toString())
        }

        // Tani telefon potrafi zabić renderer WebView; bez tego Android zamyka całą aplikację.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            rendererGone = true
            recreate()
            return true
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            val page = """
                <!doctype html><html lang="pl"><meta name="viewport" content="width=device-width,initial-scale=1">
                <body style="font-family:sans-serif;background:#f6f6fb;text-align:center;padding:48px 24px">
                <h1>Brak połączenia</h1><p>Sprawdź internet i spróbuj jeszcze raz.</p>
                <p><a href="$home" onclick="location.replace(this.href);return false" style="display:inline-block;padding:16px 32px;background:#3b5bdb;color:#fff;border-radius:12px;text-decoration:none;font-size:20px">Spróbuj jeszcze raz</a></p>
                </body></html>
            """.trimIndent()
            view.loadDataWithBaseURL(home.toString(), page, "text/html", "utf-8", null)
        }
    }

    private inner class MicClient : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            val wantsMic = PermissionRequest.RESOURCE_AUDIO_CAPTURE in request.resources
            if (!wantsMic || !isUmiem(request.origin)) {
                request.deny()
                return
            }
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            } else {
                pendingMicRequest?.deny()
                pendingMicRequest = request
                requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), MIC_REQUEST)
            }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (pendingMicRequest == request) pendingMicRequest = null
        }
    }

    private companion object {
        const val MIC_REQUEST = 1
    }
}

@SuppressLint("ViewConstructor") // tworzony tylko z kodu
private class KidWebView(context: Context) : WebView(context) {
    override fun startActionMode(callback: ActionMode.Callback, type: Int): ActionMode? =
        super.startActionMode(SafeSelection(callback), type)

    // Celowo puste: menedżer haseł nie widzi pól strony, więc nie proponuje zapisania odpowiedzi dziecka jako hasła
    // ani wpisania PIN-u rodzica. importantForAutofill nie wystarcza, bo część żądań systemu je pomija.
    override fun onProvideAutofillVirtualStructure(structure: ViewStructure, flags: Int) = Unit
}

// WebView przebudowuje menu w onPrepareActionMode (np. po klasyfikacji tekstu), więc filtrujemy po każdym przygotowaniu.
private class SafeSelection(private val base: ActionMode.Callback) : ActionMode.Callback2() {
    private fun Menu.keepSafe() {
        for (i in size() - 1 downTo 0) {
            val id = getItem(i).itemId
            if (id !in SAFE_ITEMS) removeItem(id)
        }
    }

    override fun onCreateActionMode(mode: ActionMode, menu: Menu) = base.onCreateActionMode(mode, menu).also { menu.keepSafe() }
    override fun onPrepareActionMode(mode: ActionMode, menu: Menu) = base.onPrepareActionMode(mode, menu).also { menu.keepSafe() }
    override fun onActionItemClicked(mode: ActionMode, item: MenuItem) = base.onActionItemClicked(mode, item)
    override fun onDestroyActionMode(mode: ActionMode) = base.onDestroyActionMode(mode)
    override fun onGetContentRect(mode: ActionMode, view: View, outRect: Rect) {
        if (base is ActionMode.Callback2) base.onGetContentRect(mode, view, outRect) else super.onGetContentRect(mode, view, outRect)
    }

    private companion object {
        // Bez „Wyszukaj”, „Udostępnij”, „Tłumacz” i asystenta: każde z nich otwiera inną aplikację.
        val SAFE_ITEMS = setOf(
            android.R.id.copy, android.R.id.cut, android.R.id.paste,
            android.R.id.pasteAsPlainText, android.R.id.selectAll,
        )
    }
}
