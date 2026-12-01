"""Vercel entrypoint for the workBee FastAPI application."""

from hives.careers.app import app

__all__ = ["app"]
