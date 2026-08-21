#[cfg(windows)]
fn main() {
    let ver = env!("CARGO_PKG_VERSION").replace('.', ",");
    let version = format!("{ver},0");
    let mut res = winres::WindowsResource::new();
    res.set_icon("assets/sweetdesk.ico");
    res.set("FileDescription", "SweetDesk Remote Desktop Agent");
    res.set("ProductName", "SweetDesk");
    res.set("CompanyName", "SweetDesk");
    res.set("LegalCopyright", "MIT");
    res.set("FileVersion", &version);
    res.set("ProductVersion", &version);
    res.compile().expect("failed to embed Windows resources");
}

#[cfg(not(windows))]
fn main() {}
