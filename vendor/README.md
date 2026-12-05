# Pinned Java sidecar (MPXJ 16.11)

Any MPXJ-readable schedule is converted in-process (no compose sidecar service):

```
java -jar vendor/mpxj-convert.jar --in plan.mpp --out plan.xml
java -jar vendor/mpxj-convert.jar --in plan.mpx --out plan.xml
java -jar vendor/mpxj-convert.jar --in plan.xml --out plan.xer --format xer
```

Then the existing MSPDI XML parser / import wizard (never a second task mapper).

| Pin | Value |
|---|---|
| JRE | In-image `default-jre-headless` (`JAVA_HOME=/usr/lib/jvm/default-java`); local Homebrew/Temurin also resolve |
| Converter | `vendor/mpxj-convert.jar` (shaded, Main-Class `pmtu.MppConvert`) |
| MPXJ | `net.sf.mpxj:mpxj:16.11.0` (LGPL-2.1) |
| Source | `vendor/mpxj-convert/` (`pom.xml` + `MppConvert.java`) |
| Write formats | `--format mspdi` (default), `xer`, `pmxml` via `UniversalProjectWriter` |
| Not written | Native `.mpp` (no `MPPWriter` in 16.11) |

Rebuild the jar (does not change app data):

```
cd vendor/mpxj-convert && mvn -q package && cp target/mpxj-convert.jar ../mpxj-convert.jar
```

Fixtures: `fixtures/schedule/mpp9task.mpp`, `fixtures/schedule/sample.mpx`.

**P6 import:** XER / cheap P6 XML stay on Node parsers so they work without JRE. MPXJ is for formats Node rejects.
