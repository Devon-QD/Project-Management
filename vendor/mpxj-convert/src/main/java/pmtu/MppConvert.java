package pmtu;

import java.io.File;
import java.util.Locale;
import org.mpxj.ProjectFile;
import org.mpxj.mpp.MPPReader;
import org.mpxj.reader.ProjectReader;
import org.mpxj.reader.UniversalProjectReader;
import org.mpxj.reader.UniversalProjectReader.ProjectReaderProxy;
import org.mpxj.writer.FileFormat;
import org.mpxj.writer.UniversalProjectWriter;

/**
 * Thin CLI: any MPXJ-readable schedule → MSPDI / XER / PMXML.
 *
 *   java -jar vendor/mpxj-convert.jar --in plan.mpp --out plan.xml
 *   java -jar vendor/mpxj-convert.jar --in plan.xml --out plan.xer --format xer
 *
 * Default --format is mspdi (import path). Native .mpp write is unavailable
 * (MPXJ 16.11 has no MPPWriter).
 */
public final class MppConvert {
  private MppConvert() {}

  public static void main(String[] args) {
    String in = null;
    String out = null;
    String formatArg = "mspdi";
    for (int i = 0; i < args.length; i++) {
      if ("--in".equals(args[i]) && i + 1 < args.length) {
        in = args[++i];
      } else if ("--out".equals(args[i]) && i + 1 < args.length) {
        out = args[++i];
      } else if ("--format".equals(args[i]) && i + 1 < args.length) {
        formatArg = args[++i];
      } else if (in == null && !args[i].startsWith("-")) {
        in = args[i];
      } else if (out == null && !args[i].startsWith("-")) {
        out = args[i];
      }
    }
    if (in == null || out == null) {
      System.err.println(
          "Usage: java -jar mpxj-convert.jar --in plan.mpp --out plan.xml [--format mspdi|xer|pmxml]");
      System.exit(2);
    }
    FileFormat format = resolveFormat(formatArg);
    if (format == null) {
      System.err.println("Unsupported --format: " + formatArg + " (use mspdi, xer, or pmxml)");
      System.exit(2);
    }
    File input = new File(in);
    if (!input.isFile()) {
      System.err.println("Input not found: " + in);
      System.exit(2);
    }
    File output = new File(out);
    File parent = output.getParentFile();
    if (parent != null && !parent.exists() && !parent.mkdirs()) {
      System.err.println("Cannot create output directory: " + parent);
      System.exit(2);
    }
    try (ProjectReaderProxy proxy = new UniversalProjectReader().getProjectReaderProxy(input)) {
      if (proxy == null) {
        System.err.println("Unsupported or unreadable input format: " + in);
        System.exit(1);
      }
      ProjectReader reader = proxy.getProjectReader();
      if (reader instanceof MPPReader) {
        ((MPPReader) reader).setReadPresentationData(false);
      }
      ProjectFile project = proxy.read();
      if (project == null) {
        System.err.println("Unsupported or unreadable input format: " + in);
        System.exit(1);
      }
      new UniversalProjectWriter(format).write(project, output);
    } catch (Exception e) {
      System.err.println("Conversion failed: " + e.getMessage());
      e.printStackTrace(System.err);
      System.exit(1);
    }
  }

  private static FileFormat resolveFormat(String raw) {
    String key = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
    switch (key) {
      case "mspdi":
      case "xml":
      case "msp_xml":
        return FileFormat.MSPDI;
      case "xer":
        return FileFormat.XER;
      case "pmxml":
      case "p6_xml":
      case "primavera":
        return FileFormat.PMXML;
      default:
        return null;
    }
  }
}
