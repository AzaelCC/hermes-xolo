// The Hermes gateway protocol: generated contract types, the JSON-RPC channel, reconnect backoff.
// Pure Kotlin, no I/O: transports live in :hermes-client.
plugins {
    alias(libs.plugins.xolo.jvm.library)
    alias(libs.plugins.kotlin.serialization)
}

kotlin {
    explicitApi()
    compilerOptions {
        optIn.add("kotlinx.serialization.ExperimentalSerializationApi")
    }
}

val codegen = configurations.dependencyScope("codegen")
val codegenClasspath = configurations.resolvable("codegenClasspath") {
    extendsFrom(codegen.get())
    attributes { attribute(Usage.USAGE_ATTRIBUTE, objects.named(Usage.JAVA_RUNTIME)) }
}

dependencies {
    codegen(project(":codegen"))
    api(libs.kotlinx.serialization.json)
    api(libs.kotlinx.coroutines.core)
    testImplementation(libs.kotlinx.coroutines.test)
}

val generateGatewayContract = tasks.register<JavaExec>("generateGatewayContract") {
    description = "Generates Kotlin types from Hermes' gateway contract (spec/hermes)."
    val spec = layout.projectDirectory.dir("../../spec/hermes")
    val contract = spec.file("gateway-contract.openrpc.json")
    val pin = spec.file("contract.properties")
    val output = layout.buildDirectory.dir("generated/gatewayContract")

    classpath(codegenClasspath)
    mainClass = "io.github.azaelcc.xolo.codegen.MainKt"
    inputs.file(contract).withPathSensitivity(PathSensitivity.NONE)
    inputs.file(pin).withPathSensitivity(PathSensitivity.NONE)
    outputs.dir(output)
    outputs.cacheIf { true }
    argumentProviders += CommandLineArgumentProvider {
        listOf(
            contract.asFile.absolutePath,
            pin.asFile.absolutePath,
            output.get().asFile.absolutePath,
            "io.github.azaelcc.xolo.protocol.contract",
            "io.github.azaelcc.xolo.protocol",
        )
    }
}

kotlin.sourceSets.main {
    kotlin.srcDir(generateGatewayContract)
}
