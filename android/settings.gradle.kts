pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // JitPack builds from GitHub tags: trusted for this one library only.
        exclusiveContent {
            forRepository { maven("https://jitpack.io") }
            filter { includeGroup("com.github.yogesharc") }
        }
        // Wire's own repository: trusted for its encryption library only.
        exclusiveContent {
            forRepository { maven("https://maven.wire.com") }
            filter { includeGroup("com.wire") }
        }
    }
}
rootProject.name = "huginn"
include(":core", ":app")
