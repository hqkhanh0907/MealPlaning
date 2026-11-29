fn main() {
    println!("cargo:rerun-if-env-changed=HEALTHMATE_LAB_PORT");
    if std::env::var_os("CARGO_FEATURE_LAB_LOOPBACK").is_some() {
        let port = std::env::var("HEALTHMATE_LAB_PORT")
            .expect("set HEALTHMATE_LAB_PORT for the lab flavor");
        let valid = port
            .parse::<u16>()
            .ok()
            .filter(|v| *v > 0 && v.to_string() == port)
            .expect("lab port must be decimal 1..65535");
        println!("cargo:rustc-env=HEALTHMATE_COMPILED_LAB_PORT={valid}");
    }
    day_build::prebuild_project().expect("prepare HealthMate resources");
}
