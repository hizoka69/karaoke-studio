import sys
import os

# Directorio donde está este script
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Agregar al path para que encuentre los módulos
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

# Setear ruta del cache
CACHE_DIR = os.path.join(BASE_DIR, '..', 'cache')
os.environ['KARAOKE_CACHE'] = os.path.normpath(CACHE_DIR)

print(f"[Start] BASE_DIR: {BASE_DIR}")
print(f"[Start] CACHE: {os.environ['KARAOKE_CACHE']}")

# Ejecutar main.py
exec(compile(open(os.path.join(BASE_DIR, 'main.py')).read(), os.path.join(BASE_DIR, 'main.py'), 'exec'))