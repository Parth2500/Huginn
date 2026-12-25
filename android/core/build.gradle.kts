import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// Plain Kotlin: nothing Android in here, so it can move to Kotlin Multiplatform later.
plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

kotlin.compilerOptions.jvmTarget.set(JvmTarget.JVM_17)
tasks.withType<JavaCompile>().configureEach { options.release.set(17) }

dependencies {
    api(libs.serialization.json)
    api(libs.coroutines.core)
    // socket.io asks for OkHttp 3.12, long unsupported; the current one replaces it for both.
    api(libs.okhttp)
    api(libs.socketio)
    // The JVM build here, the Android one in :app: same classes, different native code.
    compileOnly(libs.core.crypto.jvm)
    testImplementation(libs.core.crypto.jvm)
    testImplementation(libs.mockwebserver)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.junit)
}
