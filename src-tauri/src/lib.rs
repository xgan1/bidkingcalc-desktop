use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};

const MARGIN_LOGICAL: f64 = 10.0;
// Bar 模式：竖着躺在屏幕右边的长条（窄宽 + 高个），尽量少挡游戏画面。
const BAR_WIDTH_LOGICAL: f64 = 70.0;
const BAR_HEIGHT_LOGICAL: f64 = 360.0;
const BAR_VISIBLE_EDGE_LOGICAL: i32 = 14;
// Detail 模式：占主显示器右半 50%、高 85%，鼠标移开自动收回 bar。
const DETAIL_WIDTH_RATIO: f64 = 0.50;
const DETAIL_HEIGHT_RATIO: f64 = 0.85;
const PEEK_WIDTH_LOGICAL: f64 = BAR_WIDTH_LOGICAL;
const PEEK_HEIGHT_RATIO: f64 = 0.85;
const RANGE_PICKER_BACKGROUND_FILE: &str = "bidkingcalc-range-picker-background.png";
const DEBUG_LOG_FILE: &str = "bidkingcalc-debug.log";
const CAPTURE_REGION_FILE: &str = "capture-region.json";

/// 记录 bar 模式下用户拖到的 y 位置，detail → bar 切回时还原。
const BAR_USER_Y_UNSET: i32 = i32::MIN;
static BAR_USER_Y: AtomicI32 = AtomicI32::new(BAR_USER_Y_UNSET);
static APP_EXITING: AtomicBool = AtomicBool::new(false);

static LOG_INIT: OnceLock<()> = OnceLock::new();
static OCR_WORKER: OnceLock<Mutex<Option<OcrWorker>>> = OnceLock::new();
static OCR_ENGINE_PREF: OnceLock<Mutex<OcrEnginePreference>> = OnceLock::new();

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum OcrEnginePreference {
    Auto,
    Rapid,
    Paddle,
}

impl OcrEnginePreference {
    fn from_str(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "auto" => Some(Self::Auto),
            "rapid" | "onnx" | "compressed" | "lite" => Some(Self::Rapid),
            "paddle" | "full" | "legacy" => Some(Self::Paddle),
            _ => None,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Rapid => "rapid",
            Self::Paddle => "paddle",
        }
    }
}

fn ocr_engine_pref_cell() -> &'static Mutex<OcrEnginePreference> {
    OCR_ENGINE_PREF.get_or_init(|| {
        let pref = std::env::var("BIDKING_OCR_ENGINE")
            .ok()
            .and_then(|v| OcrEnginePreference::from_str(&v))
            .unwrap_or(OcrEnginePreference::Auto);
        Mutex::new(pref)
    })
}

fn current_ocr_engine_pref() -> OcrEnginePreference {
    ocr_engine_pref_cell()
        .lock()
        .map(|g| *g)
        .unwrap_or(OcrEnginePreference::Auto)
}

fn set_ocr_engine_pref(pref: OcrEnginePreference) {
    if let Ok(mut guard) = ocr_engine_pref_cell().lock() {
        *guard = pref;
    }
}

fn reset_ocr_worker() {
    if let Some(cell) = OCR_WORKER.get() {
        if let Ok(mut guard) = cell.lock() {
            *guard = None;
        }
    }
}

#[derive(Clone)]
struct OcrLaunch {
    program: PathBuf,
    args: Vec<String>,
    cwd: Option<PathBuf>,
    label: &'static str,
}

fn logical_px(value: f64, scale: f64) -> i32 {
    (value * scale).round() as i32
}

fn debug_log_path() -> PathBuf {
    std::env::temp_dir().join(DEBUG_LOG_FILE)
}

/// 写一行到磁盘日志（每行 flush，崩溃时也不丢最后一行），同时镜像到 stderr。
fn dlog(msg: &str) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let line = format!("[{}] {}\n", now, msg);
    eprintln!("{}", line.trim_end_matches('\n'));
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(debug_log_path())
    {
        let _ = f.write_all(line.as_bytes());
        let _ = f.flush();
    }
}

fn init_debug_log() {
    LOG_INIT.get_or_init(|| {
        dlog(&format!(
            "===== session start pid={} log={} =====",
            std::process::id(),
            debug_log_path().to_string_lossy()
        ));
        let prev_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            dlog(&format!("PANIC: {}", info));
            prev_hook(info);
        }));
    });
}

fn capture_screen_base64() -> Result<String, String> {
    println!("[capture_screen] start");
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    println!("[capture_screen] monitors={}", monitors.len());
    let monitor = monitors
        .into_iter()
        .next()
        .ok_or_else(|| "未找到显示器".to_string())?;
    let image = monitor.capture_image().map_err(|e| e.to_string())?;
    println!(
        "[capture_screen] captured size={}x{}",
        image.width(),
        image.height()
    );
    let mut bytes: Vec<u8> = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut bytes);
    image
        .write_to(&mut cursor, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    println!("[capture_screen] png_bytes={}", bytes.len());
    Ok(BASE64.encode(bytes))
}

#[tauri::command]
async fn capture_screen() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(capture_screen_base64)
        .await
        .map_err(|e| format!("截图后台任务失败：{}", e))?
}

#[tauri::command]
fn read_image_file_base64(path: String) -> Result<String, String> {
    println!("[read_image_file_base64] path={}", path);
    let bytes = std::fs::read(&path).map_err(|e| {
        let msg = e.to_string();
        eprintln!(
            "[read_image_file_base64] read failed path={} error={}",
            path, msg
        );
        msg
    })?;
    println!(
        "[read_image_file_base64] read success path={} bytes={}",
        path,
        bytes.len()
    );
    Ok(BASE64.encode(bytes))
}

struct OcrWorker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    label: String,
    program: String,
}

impl Drop for OcrWorker {
    fn drop(&mut self) {
        let _ = writeln!(self.stdin, r#"{{"cmd":"shutdown"}}"#);
        let _ = self.stdin.flush();
        let _ = self.child.kill();
    }
}

#[derive(serde::Deserialize)]
struct OcrWorkerResponse {
    ok: bool,
    text: Option<String>,
    error: Option<String>,
}

fn project_root_from_manifest() -> Result<PathBuf, String> {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "无法定位桌面项目目录".to_string())
}

fn path_exists(path: &Path) -> bool {
    path.exists()
}

fn rapid_ocr_launch_candidates(root: &Path, app: Option<&AppHandle>) -> Vec<OcrLaunch> {
    let mut out = Vec::new();

    let bundled = root
        .join("ocr-runtime")
        .join("dist")
        .join("bidking-ocr-worker")
        .join("bidking-ocr-worker.exe");
    if path_exists(&bundled) {
        out.push(OcrLaunch {
            program: bundled.clone(),
            args: vec![],
            cwd: Some(bundled.parent().unwrap().to_path_buf()),
            label: "rapidocr-onnx-bundled",
        });
    }

    if let Some(app) = app {
        if let Ok(resource_dir) = app.path().resource_dir() {
            let resource_worker = resource_dir
                .join("ocr")
                .join("bidking-ocr-worker")
                .join("bidking-ocr-worker.exe");
            if path_exists(&resource_worker) {
                out.push(OcrLaunch {
                    program: resource_worker.clone(),
                    args: vec![],
                    cwd: Some(resource_worker.parent().unwrap().to_path_buf()),
                    label: "rapidocr-onnx-resource",
                });
            }
        }
    }

    let rapid_python = root
        .join(".venv-ocr-rapid")
        .join("Scripts")
        .join("python.exe");
    let rapid_script = root.join("ocr-runtime").join("rapid_ocr_worker.py");
    if path_exists(&rapid_python) && path_exists(&rapid_script) {
        out.push(OcrLaunch {
            program: rapid_python,
            args: vec![rapid_script.to_string_lossy().to_string()],
            cwd: Some(root.to_path_buf()),
            label: "rapidocr-onnx-dev",
        });
    }

    out
}

fn paddle_ocr_launch_candidates(root: &Path) -> Vec<OcrLaunch> {
    let paddle_python = root
        .join(".venv-ocr-eval")
        .join("Scripts")
        .join("python.exe");
    let paddle_script = root.join("ocr-eval").join("paddle_ocr_worker.py");
    if path_exists(&paddle_python) && path_exists(&paddle_script) {
        return vec![OcrLaunch {
            program: paddle_python,
            args: vec![paddle_script.to_string_lossy().to_string()],
            cwd: Some(root.to_path_buf()),
            label: "paddle-legacy-dev",
        }];
    }
    Vec::new()
}

fn resolve_ocr_launch(app: Option<&AppHandle>) -> Result<OcrLaunch, String> {
    let root = project_root_from_manifest()?;
    let pref = current_ocr_engine_pref();
    let rapid = rapid_ocr_launch_candidates(&root, app);
    let paddle = paddle_ocr_launch_candidates(&root);

    let pick = |candidates: &[OcrLaunch]| candidates.first().cloned();

    let launch = match pref {
        OcrEnginePreference::Rapid => pick(&rapid),
        OcrEnginePreference::Paddle => pick(&paddle),
        OcrEnginePreference::Auto => pick(&rapid).or_else(|| pick(&paddle)),
    };

    if let Some(launch) = launch {
        return Ok(launch);
    }

    let hint = match pref {
        OcrEnginePreference::Rapid => {
            "压缩版 OCR 未找到。请执行 scripts/build-ocr-runtime.ps1，或创建 .venv-ocr-rapid。"
        }
        OcrEnginePreference::Paddle => {
            "完整版 Paddle OCR 未找到。请配置 ocr-eval/.venv-ocr-eval（见 ocr-eval 说明）。"
        }
        OcrEnginePreference::Auto => {
            "未找到 OCR 运行时。请先执行 scripts/build-ocr-runtime.ps1，或配置 .venv-ocr-rapid / .venv-ocr-eval。"
        }
    };
    Err(hint.to_string())
}

#[derive(serde::Serialize)]
struct OcrEngineStatus {
    preference: String,
    active_label: Option<String>,
    active_program: Option<String>,
    rapid_available: bool,
    paddle_available: bool,
}

fn build_ocr_engine_status(app: Option<&AppHandle>) -> Result<OcrEngineStatus, String> {
    let root = project_root_from_manifest()?;
    let pref = current_ocr_engine_pref();
    let rapid_available = !rapid_ocr_launch_candidates(&root, app).is_empty();
    let paddle_available = !paddle_ocr_launch_candidates(&root).is_empty();

    let (active_label, active_program) = if let Some(cell) = OCR_WORKER.get() {
        if let Ok(guard) = cell.lock() {
            guard
                .as_ref()
                .map(|worker| (Some(worker.label.clone()), Some(worker.program.clone())))
                .unwrap_or((None, None))
        } else {
            (None, None)
        }
    } else {
        (None, None)
    };

    Ok(OcrEngineStatus {
        preference: pref.as_str().to_string(),
        active_label,
        active_program,
        rapid_available,
        paddle_available,
    })
}

#[tauri::command]
fn get_ocr_engine_status(app: AppHandle) -> Result<OcrEngineStatus, String> {
    build_ocr_engine_status(Some(&app))
}

#[tauri::command]
fn set_ocr_engine_mode(app: AppHandle, mode: String) -> Result<OcrEngineStatus, String> {
    let pref = OcrEnginePreference::from_str(&mode)
        .ok_or_else(|| format!("未知 OCR 模式：{}（可用 auto / rapid / paddle）", mode))?;
    set_ocr_engine_pref(pref);
    reset_ocr_worker();
    dlog(&format!("set_ocr_engine_mode: {}", pref.as_str()));
    build_ocr_engine_status(Some(&app))
}

fn read_ocr_worker_response(worker: &mut OcrWorker) -> Result<OcrWorkerResponse, String> {
    let mut line = String::new();
    loop {
        line.clear();
        let bytes = worker
            .stdout
            .read_line(&mut line)
            .map_err(|e| format!("读取 PaddleOCR worker 输出失败：{}", e))?;
        if bytes == 0 {
            return Err("PaddleOCR worker 已退出".to_string());
        }
        let trimmed = line.trim();
        if let Some(json) = trimmed.strip_prefix("BIDKINGOCR ") {
            return serde_json::from_str(json)
                .map_err(|e| format!("解析 OCR worker 输出失败：{}", e));
        }
    }
}

fn start_ocr_worker(app: Option<&AppHandle>) -> Result<OcrWorker, String> {
    let launch = resolve_ocr_launch(app)?;
    dlog(&format!(
        "start_ocr_worker: {} ({})",
        launch.program.to_string_lossy(),
        launch.label
    ));

    let mut command = Command::new(&launch.program);
    command
        .args(&launch.args)
        .env("PYTHONIOENCODING", "utf-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(cwd) = &launch.cwd {
        command.current_dir(cwd);
    }
    if launch.label == "paddle-legacy-dev" {
        command
            .env("PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT", "False")
            .env("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True");
    }
    // OCR 子进程在后台运行，不弹出黑色 cmd 窗口（否则用户关掉窗口会杀死 OCR）。
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = command
        .spawn()
        .map_err(|e| format!("启动 OCR worker 失败：{}", e))?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "无法打开 OCR worker stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法打开 OCR worker stdout".to_string())?;
    let mut worker = OcrWorker {
        label: launch.label.to_string(),
        program: launch.program.to_string_lossy().to_string(),
        child,
        stdin,
        stdout: BufReader::new(stdout),
    };
    let ready = read_ocr_worker_response(&mut worker)?;
    if !ready.ok {
        return Err(ready
            .error
            .unwrap_or_else(|| "OCR worker 初始化失败".to_string()));
    }
    Ok(worker)
}

fn recognize_image_with_ocr_worker_once(
    guard: &mut Option<OcrWorker>,
    app: Option<&AppHandle>,
    image_path: &Path,
) -> Result<String, String> {
    if guard.is_none() {
        *guard = Some(start_ocr_worker(app)?);
    }

    let worker = guard
        .as_mut()
        .ok_or_else(|| "OCR worker 不可用".to_string())?;
    let req = serde_json::json!({
        "image": image_path.to_string_lossy(),
    });
    writeln!(worker.stdin, "{}", req).map_err(|e| format!("写入 OCR worker 失败：{}", e))?;
    worker
        .stdin
        .flush()
        .map_err(|e| format!("刷新 OCR worker 失败：{}", e))?;
    let response = read_ocr_worker_response(worker)?;
    if response.ok {
        response
            .text
            .ok_or_else(|| "OCR worker 返回空文本".to_string())
    } else {
        Err(response
            .error
            .unwrap_or_else(|| "OCR worker 识别失败".to_string()))
    }
}

fn recognize_image_with_ocr_worker(
    app: Option<&AppHandle>,
    image_path: &Path,
) -> Result<String, String> {
    let worker_cell = OCR_WORKER.get_or_init(|| Mutex::new(None));
    let mut guard = worker_cell
        .lock()
        .map_err(|_| "OCR worker 锁已损坏".to_string())?;

    match recognize_image_with_ocr_worker_once(&mut guard, app, image_path) {
        Ok(text) => Ok(text),
        Err(err) => {
            dlog(&format!("recognize_image_with_ocr_worker: retry after error: {}", err));
            *guard = None;
            recognize_image_with_ocr_worker_once(&mut guard, app, image_path)
        }
    }
}

fn exit_application(app: &AppHandle) {
    if APP_EXITING.swap(true, Ordering::SeqCst) {
        return;
    }
    dlog("exit_application: shutting down all windows");
    reset_ocr_worker();
    for label in ["assistant", "range-picker"] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.close();
        }
    }
    app.exit(0);
}

#[tauri::command]
async fn recognize_image_with_paddle(
    app: AppHandle,
    base64_image: String,
    model: String,
) -> Result<String, String> {
    let _ = model;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = BASE64
            .decode(base64_image)
            .map_err(|e| format!("图片 base64 解码失败：{}", e))?;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_millis();
        let image_path = std::env::temp_dir().join(format!("bidkingcalc-paddle-{}.png", stamp));
        std::fs::write(&image_path, bytes.as_slice()).map_err(|e| {
            format!(
                "写入 PaddleOCR 临时图片失败 path={} error={}",
                image_path.to_string_lossy(),
                e
            )
        })?;
        let result = recognize_image_with_ocr_worker(Some(&app), &image_path);
        let _ = std::fs::remove_file(&image_path);
        result
    })
    .await
    .map_err(|e| format!("OCR 后台任务失败：{}", e))?
}

#[tauri::command]
fn read_range_picker_background_base64() -> Result<String, String> {
    let path = range_picker_background_path();
    let path_text = path.to_string_lossy().to_string();
    println!("[range_picker] read background path={}", path_text);
    let bytes = std::fs::read(&path).map_err(|e| {
        let msg = e.to_string();
        eprintln!(
            "[range_picker] read background failed path={} error={}",
            path_text, msg
        );
        msg
    })?;
    Ok(BASE64.encode(bytes))
}

fn range_picker_background_path() -> PathBuf {
    std::env::temp_dir().join(RANGE_PICKER_BACKGROUND_FILE)
}

#[tauri::command]
fn save_capture_debug_to_desktop(path: String) -> Result<String, String> {
    println!("[save_capture_debug_to_desktop] source={}", path);
    let source = PathBuf::from(&path);
    if !source.exists() {
        let msg = format!("截图文件不存在：{}", path);
        eprintln!("[save_capture_debug_to_desktop] {}", msg);
        return Err(msg);
    }

    let desktop = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .map(|p| p.join("Desktop"))
        .filter(|p| p.exists())
        .unwrap_or_else(std::env::temp_dir);
    let file_name = source
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("bidkingcalc-capture.png");
    let target = unique_desktop_path(&desktop, file_name)?;
    std::fs::copy(&source, &target).map_err(|e| {
        let msg = e.to_string();
        eprintln!(
            "[save_capture_debug_to_desktop] copy failed source={} target={} error={}",
            path,
            target.to_string_lossy(),
            msg
        );
        msg
    })?;
    println!(
        "[save_capture_debug_to_desktop] copy success target={}",
        target.to_string_lossy()
    );
    Ok(target.to_string_lossy().to_string())
}

fn unique_desktop_path(dir: &Path, file_name: &str) -> Result<PathBuf, String> {
    let original = PathBuf::from(file_name);
    let stem = original
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("bidkingcalc-capture");
    let ext = original
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("png");
    for i in 0..1000 {
        let candidate = if i == 0 {
            dir.join(file_name)
        } else {
            dir.join(format!("{}-{}.{}", stem, i, ext))
        };
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err("无法生成不冲突的桌面文件名".to_string())
}

#[tauri::command]
fn open_capture_region_picker(app: AppHandle) -> Result<(), String> {
    dlog("open_capture_region_picker: enter");

    let win = app
        .get_webview_window("range-picker")
        .ok_or_else(|| "range-picker window missing".to_string())?;

    // 1) 在覆盖层弹出之前抓一张主显示器的全屏作为背景图。
    dlog("open_capture_region_picker: capturing background screenshot");
    let background_base64 = capture_screen_base64()?;
    let background_bytes = BASE64.decode(&background_base64).map_err(|e| {
        let msg = format!("background base64 decode failed: {}", e);
        dlog(&msg);
        msg
    })?;
    let background_path = range_picker_background_path();
    if let Err(e) = std::fs::write(&background_path, background_bytes.as_slice()) {
        let msg = format!(
            "write background failed path={} error={}",
            background_path.to_string_lossy(),
            e
        );
        dlog(&msg);
        return Err(msg);
    }
    dlog(&format!(
        "open_capture_region_picker: background ready path={} bytes={}",
        background_path.to_string_lossy(),
        background_bytes.len()
    ));

    // 2) 拿主显示器的物理尺寸/位置/缩放比。
    dlog("open_capture_region_picker: querying monitors");
    let monitors = app.available_monitors().map_err(|e| {
        let msg = format!("available_monitors error: {}", e);
        dlog(&msg);
        msg
    })?;
    if monitors.is_empty() {
        let msg = "no monitors detected".to_string();
        dlog(&msg);
        return Err(msg);
    }
    let monitor = monitors.into_iter().next().unwrap();
    let mon_pos = monitor.position().clone();
    let mon_size = monitor.size().clone();
    let scale = monitor.scale_factor();
    dlog(&format!(
        "open_capture_region_picker: monitor pos=({},{}) size={}x{} scale={}",
        mon_pos.x, mon_pos.y, mon_size.width, mon_size.height, scale
    ));

    dlog("range_picker: notify background updated");
    if let Err(e) = app.emit("range-picker-background-updated", ()) {
        dlog(&format!(
            "range_picker: emit background updated failed: {}",
            e
        ));
    }

    // 3) 一项一项 set，每项独立 try/catch+日志。任何一项失败都只记日志、继续走，
    //    避免单点失败让整个 picker 不可用——丢点装饰视觉总比整个不能用强。
    dlog("range_picker: set_decorations(false)");
    if let Err(e) = win.set_decorations(false) {
        dlog(&format!("range_picker: set_decorations failed: {}", e));
    }
    dlog("range_picker: set_resizable(false)");
    if let Err(e) = win.set_resizable(false) {
        dlog(&format!("range_picker: set_resizable failed: {}", e));
    }
    dlog("range_picker: set_skip_taskbar(true)");
    if let Err(e) = win.set_skip_taskbar(true) {
        dlog(&format!("range_picker: set_skip_taskbar failed: {}", e));
    }
    dlog("range_picker: set_always_on_top(true)");
    if let Err(e) = win.set_always_on_top(true) {
        dlog(&format!("range_picker: set_always_on_top failed: {}", e));
    }
    dlog("range_picker: set_position(physical)");
    if let Err(e) = win.set_position(PhysicalPosition::new(mon_pos.x, mon_pos.y)) {
        dlog(&format!("range_picker: set_position failed: {}", e));
    }
    dlog("range_picker: set_size(physical)");
    if let Err(e) = win.set_size(PhysicalSize::new(mon_size.width, mon_size.height)) {
        dlog(&format!("range_picker: set_size failed: {}", e));
    }
    dlog("range_picker: show()");
    if let Err(e) = win.show() {
        dlog(&format!("range_picker: show failed: {}", e));
    }
    dlog("range_picker: set_focus()");
    if let Err(e) = win.set_focus() {
        dlog(&format!("range_picker: set_focus failed: {}", e));
    }
    dlog("open_capture_region_picker: success (all setters returned)");
    Ok(())
}

#[tauri::command]
fn close_capture_region_picker(app: AppHandle) -> Result<(), String> {
    dlog("close_capture_region_picker: enter");
    if let Some(win) = app.get_webview_window("range-picker") {
        dlog("close_capture_region_picker: hiding window");
        if let Err(e) = win.hide() {
            let msg = format!("hide failed: {}", e);
            dlog(&msg);
            return Err(msg);
        }
        dlog("close_capture_region_picker: window hidden");
    } else {
        dlog("close_capture_region_picker: window not found, no-op");
    }
    Ok(())
}

/// 给前端用的"把这行字写到调试日志文件"通道，让覆盖层 webview 的 console.* 也能落盘。
#[tauri::command]
fn append_debug_log(line: String) -> Result<(), String> {
    dlog(&format!("[front] {}", line));
    Ok(())
}

/// 截图范围 JSON 在磁盘上的位置：%LOCALAPPDATA%\bidkingcalc\capture-region.json
/// （取不到 LOCALAPPDATA 时回退到 %TEMP%；前者跨重启不会被清理。）
fn capture_region_storage_path() -> PathBuf {
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
        let mut p = PathBuf::from(local_app_data);
        p.push("bidkingcalc");
        let _ = std::fs::create_dir_all(&p);
        p.push(CAPTURE_REGION_FILE);
        return p;
    }
    std::env::temp_dir().join(CAPTURE_REGION_FILE)
}

#[tauri::command]
fn save_capture_region_to_disk(region_json: String) -> Result<(), String> {
    let path = capture_region_storage_path();
    if let Err(e) = std::fs::write(&path, region_json.as_bytes()) {
        let msg = format!(
            "save_capture_region_to_disk failed path={} error={}",
            path.to_string_lossy(),
            e
        );
        dlog(&msg);
        return Err(msg);
    }
    dlog(&format!(
        "save_capture_region_to_disk: written {} bytes to {}",
        region_json.len(),
        path.to_string_lossy()
    ));
    Ok(())
}

#[tauri::command]
fn load_capture_region_from_disk() -> Result<Option<String>, String> {
    let path = capture_region_storage_path();
    if !path.exists() {
        dlog(&format!(
            "load_capture_region_from_disk: no file at {}",
            path.to_string_lossy()
        ));
        return Ok(None);
    }
    match std::fs::read_to_string(&path) {
        Ok(s) => {
            dlog(&format!(
                "load_capture_region_from_disk: read {} bytes from {}",
                s.len(),
                path.to_string_lossy()
            ));
            Ok(Some(s))
        }
        Err(e) => {
            let msg = format!(
                "load_capture_region_from_disk failed path={} error={}",
                path.to_string_lossy(),
                e
            );
            dlog(&msg);
            Err(msg)
        }
    }
}

#[tauri::command]
fn write_capture_debug_png(base64_png: String) -> Result<String, String> {
    println!(
        "[write_capture_debug_png] decode start base64_len={}",
        base64_png.len()
    );
    let bytes = BASE64.decode(base64_png).map_err(|e| {
        let msg = e.to_string();
        eprintln!("[write_capture_debug_png] decode failed error={}", msg);
        msg
    })?;
    let mut path: PathBuf = std::env::temp_dir();
    let file = format!(
        "bidkingcalc-capture-{}.png",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_millis()
    );
    path.push(file);
    let out_path = path.to_string_lossy().to_string();
    std::fs::write(&path, bytes.as_slice()).map_err(|e| {
        let msg = e.to_string();
        eprintln!(
            "[write_capture_debug_png] write failed path={} error={}",
            out_path, msg
        );
        msg
    })?;
    println!(
        "[write_capture_debug_png] write success path={} bytes={}",
        out_path,
        bytes.len()
    );
    Ok(out_path)
}

fn monitor_top_right_anchor(app: &AppHandle) -> Result<(i32, i32, i32), String> {
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let monitor = monitors.first().ok_or_else(|| "未找到显示器".to_string())?;
    let pos = monitor.position();
    let size = monitor.size();
    let scale = monitor.scale_factor();
    let right = pos.x + size.width as i32;
    let top = pos.y + logical_px(MARGIN_LOGICAL, scale);
    let bottom = pos.y + size.height as i32;
    Ok((right, top, bottom))
}

/// 切换 assistant 窗口尺寸：
///   - "bar"    → 顶上长条 (BAR_WIDTH_LOGICAL × BAR_HEIGHT_LOGICAL)，y 还原到拖动到的位置
///   - "peek"   → 屏幕右侧窄条 (10% × 85%)，展示按钮
///   - "detail" → 屏幕右半的大面板 (50% × 85%)，顶端贴顶
///
/// 之前有一个 set_assistant_expanded(bool) 的命令，已被本命令取代。
#[tauri::command]
fn set_assistant_mode(app: AppHandle, mode: String) -> Result<(), String> {
    let assistant = app
        .get_webview_window("assistant")
        .ok_or_else(|| "assistant window missing".to_string())?;

    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let monitor = monitors.first().ok_or_else(|| "no monitor".to_string())?;
    let mon_pos = monitor.position();
    let mon_size = monitor.size();
    let scale = monitor.scale_factor();

    let margin = logical_px(MARGIN_LOGICAL, scale);
    let right = mon_pos.x + mon_size.width as i32;
    let top = mon_pos.y + margin;
    let bottom = mon_pos.y + mon_size.height as i32;

    match mode.as_str() {
        "bar" => {
            let bar_w = logical_px(BAR_WIDTH_LOGICAL, scale);
            let bar_h = logical_px(BAR_HEIGHT_LOGICAL, scale);
            // 收缩态贴齐屏幕右边，只露出一条边；避免最右侧 hover 时窗口来回进出。
            let x = right - logical_px(BAR_VISIBLE_EDGE_LOGICAL as f64, scale);
            let stored_y = BAR_USER_Y.load(Ordering::Relaxed);
            let target_y = if stored_y == BAR_USER_Y_UNSET {
                top + (mon_size.height as i32 / 3)
            } else {
                stored_y
            };
            let max_y = (bottom - bar_h - margin).max(top);
            let y = target_y.clamp(top, max_y);
            assistant
                .set_size(PhysicalSize::new(bar_w as u32, bar_h as u32))
                .map_err(|e| e.to_string())?;
            assistant
                .set_position(PhysicalPosition::new(x, y))
                .map_err(|e| e.to_string())?;
            BAR_USER_Y.store(y, Ordering::Relaxed);
            dlog(&format!(
                "set_assistant_mode: bar at ({},{}) size {}x{}",
                x, y, bar_w, bar_h
            ));
        }
        "detail" => {
            let detail_w = (mon_size.width as f64 * DETAIL_WIDTH_RATIO).round() as i32;
            let detail_h = (mon_size.height as f64 * DETAIL_HEIGHT_RATIO).round() as i32;
            let x = right - detail_w;
            let y = top;
            assistant
                .set_size(PhysicalSize::new(detail_w as u32, detail_h as u32))
                .map_err(|e| e.to_string())?;
            assistant
                .set_position(PhysicalPosition::new(x, y))
                .map_err(|e| e.to_string())?;
            dlog(&format!(
                "set_assistant_mode: detail at ({},{}) size {}x{}",
                x, y, detail_w, detail_h
            ));
        }
        "peek" => {
            // 贴齐屏幕右边，避免鼠标在最右侧时因右侧留白触发 enter/leave 闪烁。
            let peek_w = logical_px(PEEK_WIDTH_LOGICAL, scale);
            let peek_h = (mon_size.height as f64 * PEEK_HEIGHT_RATIO).round() as i32;
            let x = right - peek_w;
            let y = top;
            assistant
                .set_size(PhysicalSize::new(peek_w as u32, peek_h as u32))
                .map_err(|e| e.to_string())?;
            assistant
                .set_position(PhysicalPosition::new(x, y))
                .map_err(|e| e.to_string())?;
            dlog(&format!(
                "set_assistant_mode: peek at ({},{}) size {}x{}",
                x, y, peek_w, peek_h
            ));
        }
        _ => {
            let msg = format!("set_assistant_mode: unknown mode '{}'", mode);
            dlog(&msg);
            return Err(msg);
        }
    }
    Ok(())
}

#[tauri::command]
fn drag_assistant_vertical(app: AppHandle, delta_y: i32) -> Result<(), String> {
    let assistant = app
        .get_webview_window("assistant")
        .ok_or_else(|| "assistant window missing".to_string())?;

    let (right, top, bottom) = monitor_top_right_anchor(&app)?;
    let size = assistant.outer_size().map_err(|e| e.to_string())?;
    let current = assistant.outer_position().map_err(|e| e.to_string())?;
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let monitor = monitors.first().ok_or_else(|| "未找到显示器".to_string())?;
    let scale = monitor.scale_factor();
    let margin = logical_px(MARGIN_LOGICAL, scale);

    // 只在 bar 模式下允许拖（detail 模式窗口已经接近全屏，拖也没意义）。
    let is_bar = (size.width as i32) <= logical_px(BAR_WIDTH_LOGICAL * 1.5, scale);
    if !is_bar {
        return Ok(());
    }

    let x = right - logical_px(BAR_VISIBLE_EDGE_LOGICAL as f64, scale);
    let max_y = (bottom - size.height as i32 - margin).max(top);
    let next_y = (current.y + delta_y).clamp(top, max_y);
    assistant
        .set_position(PhysicalPosition::new(x, next_y))
        .map_err(|e| e.to_string())?;
    BAR_USER_Y.store(next_y, Ordering::Relaxed);
    Ok(())
}

fn place_assistant_top_right(app: &AppHandle) -> Result<(), String> {
    set_assistant_mode(app.clone(), "bar".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_debug_log();
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            capture_screen,
            recognize_image_with_paddle,
            get_ocr_engine_status,
            set_ocr_engine_mode,
            read_image_file_base64,
            read_range_picker_background_base64,
            save_capture_debug_to_desktop,
            write_capture_debug_png,
            open_capture_region_picker,
            close_capture_region_picker,
            set_assistant_mode,
            drag_assistant_vertical,
            append_debug_log,
            save_capture_region_to_disk,
            load_capture_region_from_disk
        ])
        .setup(|app| {
            if app.get_webview_window("assistant").is_none() {
                WebviewWindowBuilder::new(app, "assistant", WebviewUrl::App("index.html".into()))
                    .title("竞拍助手")
                    .inner_size(BAR_WIDTH_LOGICAL, BAR_HEIGHT_LOGICAL)
                    .resizable(false)
                    .decorations(false)
                    .transparent(true)
                    .always_on_top(true)
                    .skip_taskbar(true)
                    .focused(false)
                    .disable_drag_drop_handler()
                    .build()
                    .map_err(|e| e.to_string())?;
            }
            if app.get_webview_window("range-picker").is_none() {
                WebviewWindowBuilder::new(
                    app,
                    "range-picker",
                    WebviewUrl::App("index.html".into()),
                )
                .title("选择截图范围")
                .inner_size(800.0, 600.0)
                .resizable(false)
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .focused(false)
                .visible(false)
                .disable_drag_drop_handler()
                .build()
                .map_err(|e| e.to_string())?;
            }
            place_assistant_top_right(app.handle())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let WindowEvent::CloseRequested { .. } = event {
                exit_application(window.app_handle());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
