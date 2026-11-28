# Pinned Java sidecar

Native Microsoft Project `.mpp` is converted with:

```
java -jar vendor/mpxj-convert.jar --in plan.mpp --out plan.xml
```

Then the existing MSPDI XML parser / import wizard.

| Pin | Value |
|---|---|
| JRE | Homebrew `openjdk` 27.0.1.1 (`/opt/homebrew/opt/openjdk`) |
| Converter | `vendor/mpxj-convert.jar` (shaded, Main-Class `pmtu.MppConvert`) |
| MPXJ | `net.sf.mpxj:mpxj:16.11.0` (LGPL-2.1) |
| Source | `vendor/mpxj-convert/` (`pom.xml` + `MppConvert.java`) |

Rebuild the jar (does not change app data):

```
cd vendor/mpxj-convert && mvn -q package && cp target/mpxj-convert.jar ../mpxj-convert.jar
```

Fixture used for convert QA: `fixtures/schedule/mpp9task.mpp` (MPXJ junit data, same license).
