package io.github.azaelcc.xolo.codegen

private val WORD_SPLIT = Regex("[^A-Za-z0-9]+")
private val CAMEL_HUMP = Regex("([a-z0-9])([A-Z])")

/** `session.events_since` → `SessionEventsSince`; `_SessionScoped` → `SessionScoped`. */
fun pascalCase(name: String): String {
    val joined = name.split(WORD_SPLIT).filter { it.isNotEmpty() }
        .joinToString("") { it.replaceFirstChar(Char::uppercaseChar) }
    if (joined.isEmpty()) throw ContractException("cannot make a type name from '$name'")
    return if (joined.first().isDigit()) "N$joined" else joined
}

/** `session_id` → `sessionId`. KotlinPoet escapes Kotlin keywords itself. */
fun camelCase(name: String): String = pascalCase(name).replaceFirstChar(Char::lowercaseChar)

/** `dangerous-command` → `DANGEROUS_COMMAND`; `inProgress` → `IN_PROGRESS`; `""` → `EMPTY`. */
fun enumConstantName(wire: String): String {
    val words = wire.replace(CAMEL_HUMP, "$1_$2").split(WORD_SPLIT).filter { it.isNotEmpty() }
    val name = words.joinToString("_") { it.uppercase() }
    return when {
        name.isEmpty() -> "EMPTY"
        name.first().isDigit() -> "V_$name"
        else -> name
    }
}
