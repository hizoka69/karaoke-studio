import subprocess
import sys
import os
import time
import webbrowser
import threading

# Ruta base relativa al exe
if getattr(sys, 'frozen', False):
    # Corriendo como .exe
    BASE_DIR = os.path.dirname(sys.executable)
else:
    # Corriendo como script
    BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

PROYECTO = os.path.join(BASE_DIR, "karaoke-app")
BACKEND_DIR = os.path.join(PROYECTO, "backend")
FRONTEND_DIR = os.path.join(PROYECTO, "frontend")
PYTHON_EXE = os.path.join(BACKEND_DIR, "venv312", "Scripts", "python.exe")
NODE_EXE = "node"

def start_backend():
    """Start FastAPI backend silently"""
    subprocess.Popen(
        [PYTHON_EXE, "main.py"],
        cwd=BACKEND_DIR,
        creationflags=subprocess.CREATE_NO_WINDOW
    )

def start_frontend():
    """Start Vite frontend silently"""
    npm_cmd = os.path.join(os.environ.get("APPDATA", ""), 
                           "..", "Local", "Programs", "nodejs", "npm.cmd")
    if not os.path.exists(npm_cmd):
        npm_cmd = "npm.cmd"
    
    subprocess.Popen(
        [npm_cmd, "run", "dev"],
        cwd=FRONTEND_DIR,
        creationflags=subprocess.CREATE_NO_WINDOW,
        shell=True
    )

def open_browser():
    """Wait then open browser"""
    time.sleep(6)
    webbrowser.open("http://localhost:3000")

if __name__ == "__main__":
    # Mostrar splash solo si no hay otra instancia
    print("Iniciando Karaoke Studio...")
    
    start_backend()
    time.sleep(2)
    start_frontend()
    
    # Abrir navegador en background
    t = threading.Thread(target=open_browser)
    t.daemon = True
    t.start()
    
    # Mantener el proceso vivo
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass