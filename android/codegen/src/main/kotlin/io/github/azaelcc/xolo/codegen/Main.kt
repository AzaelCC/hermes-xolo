package io.github.azaelcc.xolo.codegen

import java.io.File
import java.util.Properties
import kotlin.system.exitProcess

/**
 * `codegen <contract.json> <contract.properties> <output dir> <package> <runtime package>`
 *
 * Wipes the output directory first, so a schema Hermes removed leaves no stale file behind.
 */
fun main(args: Array<String>) {
    if (args.size != 5) {
        System.err.println("usage: codegen <contract.json> <contract.properties> <output dir> <package> <runtime package>")
        exitProcess(2)
    }
    val (contractPath, pinPath, outputPath, packageName, runtimePackage) = args
    val pin = Properties().apply { File(pinPath).reader().use(::load) }
    val commit = pin.getProperty("commit") ?: error("$pinPath has no 'commit'")

    val contract = OpenRpcContract.parse(File(contractPath).readText())
    val files = KotlinContractGenerator(contract, packageName, runtimePackage, commit).generate()

    val output = File(outputPath)
    output.deleteRecursively()
    output.mkdirs()
    files.forEach { it.writeTo(output) }
    println("codegen: ${files.size} files from ${contract.schemas.size} schemas (hermes-agent ${commit.take(12)})")
}
