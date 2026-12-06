package io.github.azaelcc.xolo.codegen

import com.squareup.kotlinpoet.AnnotationSpec
import com.squareup.kotlinpoet.BOOLEAN
import com.squareup.kotlinpoet.ClassName
import com.squareup.kotlinpoet.CodeBlock
import com.squareup.kotlinpoet.DOUBLE
import com.squareup.kotlinpoet.FileSpec
import com.squareup.kotlinpoet.FunSpec
import com.squareup.kotlinpoet.KModifier
import com.squareup.kotlinpoet.LIST
import com.squareup.kotlinpoet.LONG
import com.squareup.kotlinpoet.MAP
import com.squareup.kotlinpoet.MemberName
import com.squareup.kotlinpoet.ParameterSpec
import com.squareup.kotlinpoet.ParameterizedTypeName
import com.squareup.kotlinpoet.ParameterizedTypeName.Companion.parameterizedBy
import com.squareup.kotlinpoet.PropertySpec
import com.squareup.kotlinpoet.STAR
import com.squareup.kotlinpoet.STRING
import com.squareup.kotlinpoet.TypeAliasSpec
import com.squareup.kotlinpoet.TypeName
import com.squareup.kotlinpoet.TypeSpec
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * Renders an [OpenRpcContract] as Kotlin: one `@Serializable` declaration per schema, plus typed
 * descriptors for every method, server request and notification.
 *
 * Supported JSON Schema is the subset Hermes' own generator emits (Pydantic output): object with
 * properties/required/additionalProperties, the primitives, enum, const, array/items, `$ref`,
 * anyOf/oneOf (with or without a discriminator) and type lists. Anything else throws
 * [ContractException], so a contract change is handled on purpose instead of silently mistyped.
 *
 * Mapping, for the reader of the generated code:
 * - object with properties → `data class`; no properties → `data object` (closed) or `JsonObject` (open)
 * - `anyOf [X, null]` → `X?`; unions of several types → `JsonElement` (no guessing between shapes)
 * - `oneOf` + discriminator → `sealed interface` whose variants are the referenced classes
 * - string enum → `enum class` with an `UNRECOGNIZED` entry, so a newer Hermes cannot break decoding
 * - integer → `Long`, number → `Double`
 * - optional property → its contract default, or `null`
 */
class KotlinContractGenerator(
    private val contract: OpenRpcContract,
    private val packageName: String,
    private val runtimePackage: String,
    private val contractCommit: String,
) {
    private val serializable = ClassName("kotlinx.serialization", "Serializable")
    private val serialName = ClassName("kotlinx.serialization", "SerialName")
    private val encodeDefault = ClassName("kotlinx.serialization", "EncodeDefault")
    private val jsonElement = ClassName("kotlinx.serialization.json", "JsonElement")
    private val jsonObject = ClassName("kotlinx.serialization.json", "JsonObject")
    private val wireEnum = ClassName(runtimePackage, "WireEnum")
    private val wireEnumSerializer = ClassName(runtimePackage, "WireEnumSerializer")
    private val rpcMethod = ClassName(runtimePackage, "RpcMethod")
    private val serverRequestType = ClassName(runtimePackage, "ServerRequestType")
    private val notification = ClassName(runtimePackage, "Notification")
    private val serializerFn = MemberName("kotlinx.serialization", "serializer")

    /** Every generated top-level declaration by simple name; a second claim on a name is an error. */
    private val declarations = LinkedHashMap<String, Declaration>()

    /** Schema name → Kotlin class name (schema names are already PascalCase except a few private ones). */
    private val schemaClassNames: Map<String, String> = contract.schemas.keys.associateWith(::pascalCase).also { names ->
        names.values.groupBy { it }.filterValues { it.size > 1 }.keys.firstOrNull()?.let {
            throw ContractException("two schemas map to the Kotlin name $it")
        }
    }

    /** Enum classes by name, so a property default like `"pending"` can be written as `Status.PENDING`. */
    private val enumConstants = HashMap<String, Map<String, String>>()

    /** Variant class name → sealed interfaces it implements (filled while rendering unions). */
    private val variantSupertypes = HashMap<String, MutableSet<ClassName>>()

    private sealed interface Declaration {
        /** [companions] are file-level declarations that belong with the type (like a union's serializer). */
        class Type(val builder: TypeSpec.Builder, val companions: List<TypeSpec> = emptyList()) : Declaration
        class Alias(val spec: TypeAliasSpec) : Declaration
    }

    fun generate(): List<FileSpec> {
        // Enums first: property defaults that name an enum value need its constants.
        val (enums, others) = contract.schemas.toSortedMap().entries.partition { it.value.containsKey("enum") }
        for ((name, schema) in enums + others) {
            renderTopLevel(schemaClassNames.getValue(name), schema)
        }
        val files = declarations.map { (name, declaration) ->
            val file = FileSpec.builder(packageName, name).addFileComment(HEADER)
            when (declaration) {
                is Declaration.Type -> {
                    variantSupertypes[name]?.sortedBy { it.simpleName }?.forEach { declaration.builder.addSuperinterface(it) }
                    file.addType(declaration.builder.build())
                    declaration.companions.forEach(file::addType)
                }
                is Declaration.Alias -> file.addTypeAlias(declaration.spec)
            }
            file.build()
        }
        return files + registryFiles()
    }

    // ── Schemas ──────────────────────────────────────────────────────────────────────────────────

    private fun renderTopLevel(name: String, schema: JsonObject) {
        when {
            schema.containsKey("enum") -> renderEnum(name, schema)
            schema.hasProperties() -> renderDataClass(name, schema)
            schema.containsKey("discriminator") -> renderUnion(name, schema)
            schema.isClosedEmptyObject() -> declare(
                name,
                TypeSpec.objectBuilder(name).addModifiers(KModifier.DATA).addAnnotation(serializable).withDoc(schema),
            )
            else -> {
                val alias = TypeAliasSpec.builder(name, typeOf(schema, name, "value"))
                schema.description()?.let { alias.addKdoc("%L", kdoc(it)) }
                declare(name, alias.build())
            }
        }
    }

    private fun renderDataClass(name: String, schema: JsonObject) {
        val properties = schema.getValue("properties").jsonObject
        val required = schema["required"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty().toSet()
        val type = TypeSpec.classBuilder(name).addModifiers(KModifier.DATA).addAnnotation(serializable).withDoc(schema)
        val constructor = FunSpec.constructorBuilder()
        val kotlinNames = HashSet<String>()

        for ((wireName, element) in properties) {
            val property = element as? JsonObject ?: throw ContractException("$name.$wireName is not a schema")
            val kotlinName = camelCase(wireName)
            if (!kotlinNames.add(kotlinName)) throw ContractException("$name has two properties named $kotlinName")

            val const = property["const"]
            val (propertyType, default) = if (const != null) {
                constType(const, name, wireName) to literal(const)
            } else {
                resolveDefault(property, typeOf(property, name, wireName), wireName in required)
            }

            val parameter = ParameterSpec.builder(kotlinName, propertyType)
            if (default != null) parameter.defaultValue(default)
            val spec = PropertySpec.builder(kotlinName, propertyType).initializer(kotlinName)
            if (kotlinName != wireName) spec.addAnnotation(AnnotationSpec.builder(serialName).addMember("%S", wireName).build())
            // A constant is how the server tells variants apart, so it is always on the wire.
            if (const != null) spec.addAnnotation(encodeDefault)
            property.description()?.let { spec.addKdoc("%L", kdoc(it)) }

            constructor.addParameter(parameter.build())
            type.addProperty(spec.build())
        }
        declare(name, type.primaryConstructor(constructor.build()))
    }

    private fun renderEnum(name: String, schema: JsonObject) {
        val values = schema.getValue("enum").jsonArray.map {
            (it as? JsonPrimitive)?.takeIf(JsonPrimitive::isString)?.content
                ?: throw ContractException("enum $name has a non-string value $it")
        }
        val constants = LinkedHashMap<String, String>()
        for (value in values.distinct()) {
            val constant = enumConstantName(value)
            if (constant in constants.values) throw ContractException("enum $name: '$value' collides as $constant")
            constants[value] = constant
        }
        if (UNRECOGNIZED in constants.values) throw ContractException("enum $name has a value named $UNRECOGNIZED")

        val className = ClassName(packageName, name)
        val type = TypeSpec.enumBuilder(name)
            .addAnnotation(
                AnnotationSpec.builder(serializable).addMember("with = %T.Serializer::class", className).build(),
            )
            .addSuperinterface(wireEnum)
            .primaryConstructor(FunSpec.constructorBuilder().addParameter("wire", STRING).build())
            .addProperty(PropertySpec.builder("wire", STRING, KModifier.OVERRIDE).initializer("wire").build())
            .withDoc(schema)
        for ((value, constant) in constants) {
            type.addEnumConstant(constant, TypeSpec.anonymousClassBuilder().addSuperclassConstructorParameter("%S", value).build())
        }
        type.addEnumConstant(
            UNRECOGNIZED,
            TypeSpec.anonymousClassBuilder()
                .addSuperclassConstructorParameter("%S", "")
                .addKdoc("A value this build of Xolo does not know yet (sent by a newer Hermes). Never sent.")
                .build(),
        )
        type.addType(
            TypeSpec.objectBuilder("Serializer")
                .addModifiers(KModifier.INTERNAL)
                .superclass(wireEnumSerializer.parameterizedBy(className))
                .addSuperclassConstructorParameter("%S, %T.entries, %T.%L", "$packageName.$name", className, className, UNRECOGNIZED)
                .build(),
        )
        enumConstants[name] = constants
        declare(name, type)
    }

    private fun renderUnion(name: String, schema: JsonObject) {
        val discriminator = schema.getValue("discriminator").jsonObject
        val property = discriminator.getValue("propertyName").jsonPrimitive.content
        val mapping = discriminator["mapping"]?.jsonObject
            ?: throw ContractException("union $name has a discriminator without a mapping")
        val union = ClassName(packageName, name)

        val branches = CodeBlock.builder().beginControlFlow(
            "return when (val tag = element.%M[%S]?.%M?.%M)",
            MemberName("kotlinx.serialization.json", "jsonObject"),
            property,
            MemberName("kotlinx.serialization.json", "jsonPrimitive"),
            MemberName("kotlinx.serialization.json", "contentOrNull"),
        )
        for ((tag, ref) in mapping) {
            val schemaName = refName(ref.jsonPrimitive.content)
            val variant = schemaClassNames.getValue(schemaName)
            if (!contract.schemas.getValue(schemaName).hasProperties()) {
                throw ContractException("union $name: variant $schemaName is not an object")
            }
            variantSupertypes.getOrPut(variant) { linkedSetOf() }.add(union)
            branches.addStatement("%S -> %T.serializer()", tag, ClassName(packageName, variant))
        }
        branches.addStatement(
            "else -> throw %T(%P)",
            ClassName("kotlinx.serialization", "SerializationException"),
            "Unknown $name $property: \$tag",
        )
        branches.endControlFlow()

        val polymorphic = ClassName("kotlinx.serialization.json", "JsonContentPolymorphicSerializer")
        val strategy = ClassName("kotlinx.serialization", "DeserializationStrategy")
        // Interfaces cannot hold internal members, so the serializer sits beside the union in its file.
        val serializer = ClassName(packageName, "${name}Serializer")
        if (serializer.simpleName in schemaClassNames.values) {
            throw ContractException("union $name: its serializer name ${serializer.simpleName} is taken by a schema")
        }
        val type = TypeSpec.interfaceBuilder(name)
            .addModifiers(KModifier.SEALED)
            .addAnnotation(AnnotationSpec.builder(serializable).addMember("with = %T::class", serializer).build())
            .withDoc(schema)
        val serializerType = TypeSpec.objectBuilder(serializer)
            .addModifiers(KModifier.INTERNAL)
            .superclass(polymorphic.parameterizedBy(union))
            .addSuperclassConstructorParameter("%T::class", union)
            .addFunction(
                FunSpec.builder("selectDeserializer")
                    .addModifiers(KModifier.OVERRIDE)
                    .addParameter("element", jsonElement)
                    .returns(strategy.parameterizedBy(union))
                    .addCode(branches.build())
                    .build(),
            )
            .build()
        claim(name, Declaration.Type(type, listOf(serializerType)))
    }

    // ── Types ────────────────────────────────────────────────────────────────────────────────────

    /**
     * The Kotlin type for [schema], found at property [property] of [owner]. Inline enums, objects and
     * unions become top-level declarations named after their owner and property.
     */
    private fun typeOf(schema: JsonObject, owner: String, property: String): TypeName {
        schema["\$ref"]?.let { return ClassName(packageName, schemaClassNames.getValue(refName(it.jsonPrimitive.content))) }
        if (schema.containsKey("const")) return constType(schema.getValue("const"), owner, property)

        val inlineName by lazy { owner + pascalCase(property) }
        if (schema.containsKey("enum")) {
            renderEnum(inlineName, schema)
            return ClassName(packageName, inlineName)
        }
        if (schema.containsKey("discriminator")) {
            renderUnion(inlineName, schema)
            return ClassName(packageName, inlineName)
        }
        val variants = (schema["anyOf"] ?: schema["oneOf"])?.jsonArray?.map { it.jsonObject }
            ?: (schema["type"] as? JsonArray)?.map { JsonObject(mapOf("type" to it)) }
        if (variants != null) return unionOf(variants, owner, property)

        return when (val type = schema["type"]?.jsonPrimitive?.content) {
            "string" -> STRING
            "integer" -> LONG
            "number" -> DOUBLE
            "boolean" -> BOOLEAN
            "null" -> jsonElement.copy(nullable = true)
            "array" -> LIST.parameterizedBy(
                schema["items"]?.jsonObject?.let { typeOf(it, owner, "${property}_item") } ?: jsonElement,
            )
            "object", null -> when {
                schema.hasProperties() -> {
                    renderDataClass(inlineName, schema)
                    ClassName(packageName, inlineName)
                }
                schema["additionalProperties"] is JsonObject -> MAP.parameterizedBy(
                    STRING,
                    typeOf(schema.getValue("additionalProperties").jsonObject, owner, "${property}_value"),
                )
                type == "object" -> jsonObject
                schema.keys.all { it in METADATA_KEYS } -> jsonElement
                else -> throw ContractException("unsupported schema at $owner.$property: ${schema.preview()}")
            }
            else -> throw ContractException("unsupported type '$type' at $owner.$property")
        }
    }

    /** `[X, null]` → `X?`; integer and number together → `Double`; any other mix → `JsonElement`. */
    private fun unionOf(variants: List<JsonObject>, owner: String, property: String): TypeName {
        val nullable = variants.any { it["type"]?.jsonPrimitive?.contentOrNull == "null" }
        val rest = variants.filterNot { it["type"]?.jsonPrimitive?.contentOrNull == "null" }
        val single = rest.singleOrNull()
        val type = when {
            rest.isEmpty() -> jsonElement
            single != null -> typeOf(single, owner, property)
            rest.all { it["type"]?.jsonPrimitive?.contentOrNull in setOf("integer", "number") && it.size == 1 } -> DOUBLE
            else -> jsonElement
        }
        return if (nullable) type.copy(nullable = true) else type
    }

    private fun constType(value: JsonElement, owner: String, property: String): TypeName {
        val primitive = value as? JsonPrimitive ?: throw ContractException("non-primitive const at $owner.$property")
        return when {
            primitive.isString -> STRING
            primitive.booleanOrNull != null -> BOOLEAN
            primitive.longOrNull != null -> LONG
            primitive.doubleOrNull != null -> DOUBLE
            else -> throw ContractException("unsupported const at $owner.$property")
        }
    }

    /**
     * The constructor default for a property. Required properties get none (the key must be on the
     * wire). Optional ones get the contract's default when Kotlin can say it as a literal; otherwise
     * the type turns nullable with `null`, which also leaves the key off when Xolo sends it.
     */
    private fun resolveDefault(schema: JsonObject, type: TypeName, required: Boolean): Pair<TypeName, CodeBlock?> {
        if (required) return type to null
        val default = schema["default"]
        val literal = default?.let { defaultLiteral(it, type) }
        return when {
            literal != null -> type to literal
            else -> type.copy(nullable = true) to CodeBlock.of("null")
        }
    }

    private fun defaultLiteral(value: JsonElement, type: TypeName): CodeBlock? {
        val nonNull = type.copy(nullable = false)
        return when {
            value is JsonNull -> if (type.isNullable) CodeBlock.of("null") else null
            value is JsonArray && value.isEmpty() && nonNull is ParameterizedTypeName && nonNull.rawType == LIST ->
                CodeBlock.of("emptyList()")
            value is JsonObject && value.isEmpty() && nonNull is ParameterizedTypeName && nonNull.rawType == MAP ->
                CodeBlock.of("emptyMap()")
            value is JsonObject && value.isEmpty() && nonNull == jsonObject -> CodeBlock.of("%T(emptyMap())", jsonObject)
            value !is JsonPrimitive -> null
            nonNull == STRING && value.isString -> CodeBlock.of("%S", value.content)
            nonNull == BOOLEAN && !value.isString -> value.booleanOrNull?.let { CodeBlock.of("%L", it) }
            nonNull == LONG && !value.isString -> value.longOrNull?.let { CodeBlock.of("%LL", it) }
            nonNull == DOUBLE && !value.isString -> value.doubleOrNull?.let { CodeBlock.of("%L", it.toString()) }
            nonNull is ClassName && value.isString -> enumConstants[nonNull.simpleName]?.get(value.content)
                ?.let { CodeBlock.of("%T.%L", nonNull, it) }
            else -> null
        }
    }

    private fun literal(value: JsonElement): CodeBlock {
        val primitive = value.jsonPrimitive
        return when {
            primitive.isString -> CodeBlock.of("%S", primitive.content)
            primitive.longOrNull != null -> CodeBlock.of("%LL", primitive.longOrNull)
            else -> CodeBlock.of("%L", primitive.content)
        }
    }

    // ── Registries ───────────────────────────────────────────────────────────────────────────────

    private fun registryFiles(): List<FileSpec> = listOf(
        registry(
            "GatewayMethods",
            "Client→server methods of the Hermes gateway (`methods` in the contract).",
            contract.methods,
            rpcMethod,
        ),
        registry(
            "CanonicalMethods",
            "Methods only a canonical session authority serves (`x-canonical-methods`, `hermes-gateway-v1`).",
            contract.canonicalMethods,
            rpcMethod,
        ),
        registry(
            "ServerRequests",
            "Server→client requests: Hermes asks, Xolo must answer (`x-server-requests`).",
            contract.serverRequests,
            serverRequestType,
        ),
        registry(
            "GatewayNotifications",
            "Event notifications, keyed by the event `type` (`x-notifications`).",
            contract.notifications,
            notification,
        ),
        FileSpec.builder(packageName, "GatewayContractInfo").addFileComment(HEADER).addType(
            TypeSpec.objectBuilder("GatewayContractInfo")
                .addKdoc("Which Hermes contract this code was generated from (spec/hermes/contract.properties).")
                .addProperty(
                    PropertySpec.builder("HERMES_COMMIT", STRING, KModifier.CONST).initializer("%S", contractCommit).build(),
                )
                .build(),
        ).build(),
    )

    private fun registry(name: String, doc: String, endpoints: List<Endpoint>, descriptor: ClassName): FileSpec {
        val type = TypeSpec.objectBuilder(name).addKdoc("%L", doc)
        val entries = mutableListOf<String>()
        for (endpoint in endpoints.sortedBy { it.name }) {
            val entry = pascalCase(endpoint.name)
            if (entry in entries) throw ContractException("$name: two endpoints map to $entry")
            entries += entry
            val params = typeOf(endpoint.params, pascalCase(endpoint.name), "params")
            val result = endpoint.result?.let { typeOf(it, pascalCase(endpoint.name), "result") }
            val propertyType = if (result != null) descriptor.parameterizedBy(params, result) else descriptor.parameterizedBy(params)
            val init = CodeBlock.builder().add("%T(%S, %M<%T>()", descriptor, endpoint.name, serializerFn, params)
            if (result != null) init.add(", %M<%T>()", serializerFn, result)
            init.add(")")
            val property = PropertySpec.builder(entry, propertyType).initializer(init.build())
            if (endpoint.summary.isNotBlank()) property.addKdoc("%L", kdoc(endpoint.summary))
            type.addProperty(property.build())
        }
        val all = if (descriptor == notification) descriptor.parameterizedBy(STAR) else descriptor.parameterizedBy(STAR, STAR)
        type.addProperty(
            PropertySpec.builder("all", LIST.parameterizedBy(all))
                .addKdoc("Every entry, sorted by wire name.")
                .initializer("listOf(%L)", entries.joinToString(", "))
                .build(),
        )
        type.addProperty(
            PropertySpec.builder("byName", MAP.parameterizedBy(STRING, all))
                .initializer("all.associateBy { it.name }")
                .build(),
        )
        return FileSpec.builder(packageName, name).addFileComment(HEADER).addType(type.build()).build()
    }

    // ── Helpers ──────────────────────────────────────────────────────────────────────────────────

    private fun declare(name: String, builder: TypeSpec.Builder) = claim(name, Declaration.Type(builder))

    private fun declare(name: String, alias: TypeAliasSpec) = claim(name, Declaration.Alias(alias))

    private fun claim(name: String, declaration: Declaration) {
        if (name in RESERVED_NAMES) throw ContractException("schema name $name would shadow a Kotlin type")
        if (declarations.putIfAbsent(name, declaration) != null) throw ContractException("two declarations named $name")
    }

    private fun TypeSpec.Builder.withDoc(schema: JsonObject): TypeSpec.Builder = apply {
        schema.description()?.let { addKdoc("%L", kdoc(it)) }
    }

    private fun refName(ref: String): String {
        val prefix = "#/components/schemas/"
        if (!ref.startsWith(prefix)) throw ContractException("unsupported \$ref $ref")
        return ref.removePrefix(prefix)
    }

    private fun JsonObject.hasProperties() = (this["properties"] as? JsonObject)?.isNotEmpty() == true

    private fun JsonObject.isClosedEmptyObject() =
        this["type"]?.jsonPrimitive?.contentOrNull == "object" && !hasProperties() &&
            this["additionalProperties"]?.jsonPrimitive?.booleanOrNull == false

    private fun JsonObject.description() = this["description"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }

    private fun JsonObject.preview() = toString().take(200)

    private companion object {
        const val UNRECOGNIZED = "UNRECOGNIZED"
        const val HEADER = "GENERATED from spec/hermes/gateway-contract.openrpc.json by :codegen. Do not edit."

        /** Keys that describe a schema without constraining it: such a schema accepts any JSON. */
        val METADATA_KEYS = setOf("title", "description", "default")

        /** Names that would shadow types the generated code itself uses. */
        val RESERVED_NAMES = setOf(
            "Any", "Boolean", "Double", "List", "Long", "Map", "String", "Unit", "Nothing",
            "JsonElement", "JsonObject", "Serializable", "SerialName", "EncodeDefault",
            "WireEnum", "WireEnumSerializer", "RpcMethod", "ServerRequestType", "Notification",
        )

        /** KDoc text: one paragraph per blank-line block, Python's ``code`` marks turned into `code`. */
        fun kdoc(text: String): String = text.trim()
            .replace("``", "`")
            .replace("*/", "*&#47;")
            .replace("/*", "&#47;*")
    }
}
