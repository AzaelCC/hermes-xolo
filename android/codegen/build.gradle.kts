// Build-time tool: turns Hermes' OpenRPC gateway contract into Kotlin (see :protocol).
plugins {
    alias(libs.plugins.xolo.jvm.library)
}

dependencies {
    implementation(libs.kotlinpoet)
    implementation(libs.kotlinx.serialization.json)
}
