package pmtu;

import java.io.File;
import org.mpxj.ProjectFile;
import org.mpxj.mpp.MPPReader;
import org.mpxj.mspdi.MSPDIWriter;
import org.mpxj.reader.ProjectReader;
import org.mpxj.reader.UniversalProjectReader;
import org.mpxj.reader.UniversalProjectReader.ProjectReaderProxy;

/**
 * Thin CLI: native Microsoft Project .mpp → MSPDI XML.
 *
 *   java -jar vendor/mpxj-convert.jar --in plan.mpp --out plan.xml
 */
public final class MppConvert {
  private MppConvert() {}

  public static void main(String[] args) {
    String in = null;
    String out = null;
    for (int i = 0; i < args.length; i++) {
      if ("--in".equals(args[i]) && i + 1 < args.length) {
        in = args[++i];
      } else if ("--out".equals(args[i]) && i + 1 < args.length) {
        out = args[++i];
      } else if (in == null && !args[i].startsWith("-")) {
        in = args[i];
      } else if (out == null && !args[i].startsWith("-")) {
        out = args[i];
      }
    }
    if (in == null || out == null) {
      System.err.println("Usage: java -jar mpxj-convert.jar --in plan.mpp --out plan.xml");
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
      new MSPDIWriter().write(project, output);
    } catch (Exception e) {
      System.err.println("Conversion failed: " + e.getMessage());
      e.printStackTrace(System.err);
      System.exit(1);
    }
  }
}
