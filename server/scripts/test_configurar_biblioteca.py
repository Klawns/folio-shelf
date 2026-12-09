import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).with_name("configurar-biblioteca.py")
SPEC = importlib.util.spec_from_file_location("configurar_biblioteca", SCRIPT)
configurar = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(configurar)


class ConfigureTests(unittest.TestCase):
    def setUp(self):
        self.workspace = tempfile.TemporaryDirectory()
        self.project = Path(self.workspace.name) / "project with spaces"
        self.project.mkdir()
        self.env_file = self.project / ".env"
        self.env_file.write_text(
            "LIBRARY_BOOKS_DIR='/old/books'\n"
            "LIBRARY_PUBLIC_URL=https://library.example\n"
            "CUSTOM_KEY=value\n",
            encoding="utf-8",
        )
        self.books = Path(self.workspace.name) / "books with spaces"
        self.books.mkdir()
        self.project_patch = patch.object(configurar, "PROJECT", self.project)
        self.project_patch.start()

    def tearDown(self):
        self.project_patch.stop()
        self.workspace.cleanup()

    def test_env_with_directory_preserves_keys_and_quotes_spaces(self):
        contents = configurar.env_with_directory(self.env_file.read_text(encoding="utf-8"), self.books)

        self.assertIn("LIBRARY_BOOKS_DIR='" + str(self.books) + "'", contents)
        self.assertIn("LIBRARY_BOOKS_GID=" + str(self.books.stat().st_gid), contents)
        self.assertIn("LIBRARY_PUBLIC_URL=https://library.example", contents)
        self.assertIn("CUSTOM_KEY=value", contents)
        self.assertEqual(contents.count("LIBRARY_BOOKS_DIR="), 1)

    def test_validation_failure_does_not_change_env_or_create_marker(self):
        original = self.env_file.read_bytes()
        with patch.object(configurar, "compose", side_effect=ValueError("compose inválido")):
            with self.assertRaises(ValueError):
                configurar.configure(self.books)

        self.assertEqual(self.env_file.read_bytes(), original)
        self.assertFalse((self.books / ".obsidian-library").exists())
        self.assertEqual(list(self.project.glob(".books-*")), [])

    def test_start_failure_restores_env_and_removes_staging_files(self):
        original = self.env_file.read_bytes()
        calls = []

        def fake_compose(env_file, *args):
            calls.append((Path(env_file).read_text(encoding="utf-8"), args))
            if args[0] == "up" and len(calls) == 3:
                raise subprocess.CalledProcessError(1, ["docker", "compose"])

        with patch.object(configurar, "compose", side_effect=fake_compose):
            with self.assertRaises(subprocess.CalledProcessError):
                configurar.configure(self.books)

        self.assertEqual(self.env_file.read_bytes(), original)
        self.assertTrue((self.books / ".obsidian-library").is_file())
        self.assertEqual(list(self.project.glob(".env.backup-*")), [])
        self.assertEqual(list(self.project.glob(".books-*")), [])
        self.assertEqual(calls[0][1][0], "config")
        self.assertEqual(calls[1][1][0], "run")

    def test_recovery_failure_reports_original_and_recovery_errors(self):
        failures = [
            subprocess.CalledProcessError(1, ["docker", "compose", "up"]),
            subprocess.CalledProcessError(2, ["docker", "compose", "up"]),
        ]

        def fake_compose(_env_file, *args):
            if args[0] == "up":
                raise failures.pop(0)

        with patch.object(configurar, "compose", side_effect=fake_compose):
            with self.assertRaises(configurar.ConfigurationRollbackError) as raised:
                configurar.configure(self.books)

        error = raised.exception
        self.assertEqual(error.original_error.returncode, 1)
        self.assertEqual(error.recovery_error.returncode, 2)
        self.assertIn("falha original", str(error))
        self.assertIn("falha da recuperação", str(error))
        self.assertEqual(list(self.project.glob(".books-*")), [])


if __name__ == "__main__":
    unittest.main()
