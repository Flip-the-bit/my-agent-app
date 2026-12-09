import os  # Used to read environment variables from your system
from dotenv import load_dotenv  # Used to load variables from a local .env file
import psycopg  # The PostgreSQL adapter that connects Python to Neon

# 1. Read the .env file in your project folder and load its variables into os.environ
load_dotenv(".env.local")

try:
    # 2. Fetch the connection string stored under the key 'DATABASE_URL'
    database_url = os.environ["DATABASE_URL"]

    # 3. Open a connection to Neon using a 'with' block so it closes automatically when done
    with psycopg.connect(database_url) as conn:
        # 4. Print the active database name from the connection metadata to confirm success
        print("✅ Connected to:", conn.info.dbname)

except KeyError:
    # Runs if DATABASE_URL is missing from your .env file or system environment
    print("❌ Error: 'DATABASE_URL' was not found. Check your .env file.")

except psycopg.OperationalError as e:
    # Runs if Neon rejects the connection (e.g., wrong password, invalid host, or network/SSL issue)
    print("❌ Database connection failed:", e)

except Exception as e:
    # Catches any other unexpected errors
    print("❌ Unexpected error:", e)