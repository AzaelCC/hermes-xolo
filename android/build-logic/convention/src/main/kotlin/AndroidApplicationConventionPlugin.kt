import com.android.build.api.dsl.ApplicationExtension
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.kotlin.dsl.configure
import org.gradle.kotlin.dsl.dependencies

/**
 * The Android app module: AGP with its built-in Kotlin support, Compose, and Xolo's SDK levels.
 * Library modules get their own convention plugin when the first one lands.
 */
class AndroidApplicationConventionPlugin : Plugin<Project> {
    override fun apply(target: Project) = with(target) {
        pluginManager.apply("com.android.application")
        pluginManager.apply("org.jetbrains.kotlin.plugin.compose")

        extensions.configure<ApplicationExtension> {
            compileSdk = libs.version("android-compileSdk").toInt()
            // Compose 1.13 needs a minor SDK release (37.1+); targetSdk stays on the major level.
            compileSdkMinor = libs.version("android-compileSdkMinor").toInt()
            defaultConfig {
                minSdk = libs.version("android-minSdk").toInt()
                targetSdk = libs.version("android-targetSdk").toInt()
            }
            compileOptions {
                sourceCompatibility = XOLO_JAVA_VERSION
                targetCompatibility = XOLO_JAVA_VERSION
            }
            buildFeatures {
                compose = true
            }
            lint {
                warningsAsErrors = false
                abortOnError = true
                checkDependencies = true
            }
        }

        dependencies {
            val bom = platform(libs.library("compose-bom"))
            "implementation"(bom)
            "implementation"(libs.library("compose-ui"))
            "implementation"(libs.library("compose-material3"))
            "implementation"(libs.library("compose-ui-tooling-preview"))
            "debugImplementation"(libs.library("compose-ui-tooling"))
        }
    }
}
