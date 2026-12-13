// SPDX-License-Identifier: MPL-2.0
import java.nio.file.Path;
import zombie.core.znet.SteamWorkshopItem;

/**
 * Checks one staged map using the installed game's local Workshop validator.
 *
 * <p>The test reads the item metadata, checks the preview and invokes the same
 * contents check used by the Workshop screen. It never creates or submits items.
 */
public final class CheckWorkshop {
    // Accept only an existing stage within this project's build directory.
    public static void main(String[] args) throws Exception {
        Path stage = Path.of(args[0]).toRealPath();
        if (!stage.startsWith(Path.of("build").toRealPath())) {
            throw new IllegalArgumentException("Use a project-local stage");
        }
        // The validator expects a game base and a profile containing Workshop/.
        Path game = Path.of(SteamWorkshopItem.class.getProtectionDomain()
                .getCodeSource().getLocation().toURI()).getParent();
        zombie.ZomboidFileSystem.instance.base.set(game.toFile());
        zombie.ZomboidFileSystem.instance.setCacheDir(stage.getParent().getParent().toString());
        SteamWorkshopItem item = new SteamWorkshopItem(stage.toString());
        if (!item.readWorkshopTxt()) {
            throw new IllegalStateException("Failed to read workshop.txt");
        }
        String preview = item.validatePreviewImage(stage.resolve("preview.png"));
        if (preview != null) {
            throw new IllegalStateException(preview);
        }
        String result = item.validateContents();
        if (result != null) {
            throw new IllegalStateException(result);
        }
        System.out.println("PASS metadata, preview and contents for " + stage.getFileName());
    }
}
