import requests

from app.config import settings


def generate_response(
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.3,
) -> str:
    """
    Generate a response using the configured Ollama language model.
    """

    if not system_prompt.strip():
        raise ValueError("System prompt cannot be empty.")

    if not user_prompt.strip():
        raise ValueError("User prompt cannot be empty.")

    url = f"{settings.ollama_base_url.rstrip('/')}/api/chat"

    payload = {
        "model": settings.ollama_model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "stream": False,
        "options": {
            "temperature": temperature,
        },
    }

    try:
        response = requests.post(
            url,
            json=payload,
            timeout=settings.ollama_timeout,
        )

        response.raise_for_status()
        data = response.json()

        answer = data.get("message", {}).get("content", "")

        if not isinstance(answer, str) or not answer.strip():
            raise RuntimeError(
                "Ollama returned an empty or invalid response."
            )

        return answer.strip()

    except requests.exceptions.Timeout as exc:
        raise RuntimeError(
            "Ollama request timed out. Try again or increase "
            "OLLAMA_TIMEOUT."
        ) from exc

    except requests.exceptions.ConnectionError as exc:
        raise RuntimeError(
            "Could not connect to Ollama. Make sure Ollama is running."
        ) from exc

    except requests.exceptions.HTTPError as exc:
        raise RuntimeError(
            f"Ollama API returned an HTTP error: {exc}"
        ) from exc

    except requests.exceptions.RequestException as exc:
        raise RuntimeError(
            f"An error occurred while communicating with Ollama: {exc}"
        ) from exc
