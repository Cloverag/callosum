"""Starting the API does not load what only some servers use. Nothing else would show it coming back."""

import subprocess
import sys


def test_the_api_starts_without_the_file_readers_or_authlib():
    code = (
        "import os, sys; os.environ['MERIDIAN_OIDC_ISSUER'] = ''\n"
        "import meridian.api.main\n"
        "from callosum import llm\n"
        "print(sorted({'pypdf', 'docx', 'authlib'} & set(sys.modules)), llm.tls.cache_info().currsize)"
    )
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True).stdout
    assert out.split("\n")[-2] == "[] 0"
