import sys
import os

# Directorio donde está este script
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Agregar al path para que encuentre los módulos
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

# Setear ruta del cache solo si Electron no definió una ruta escribible (ej. %APPDATA%)
CACHE_DIR = os.path.join(BASE_DIR, '..', 'cache')
os.environ.setdefault('KARAOKE_CACHE', os.path.normpath(CACHE_DIR))

print(f"[Start] BASE_DIR: {BASE_DIR}")
print(f"[Start] CACHE: {os.environ['KARAOKE_CACHE']}")

# Ejecutar main.py en UTF-8 (evita errores de encoding en Windows cp1252)
main_path = os.path.join(BASE_DIR, 'main.py')
with open(main_path, 'r', encoding='utf-8') as f:
    code = f.read()
exec(compile(code, main_path, 'exec'))