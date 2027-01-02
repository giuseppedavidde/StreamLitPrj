# StreamLitPrj
Streamlit Github Python Deployment Repo

# Portfolio Reader

Portfolio_Reader.py is a Streamlit web application designed to help users upload, analyze, and visualize their investment portfolios. The app allows users to easily import portfolio data (semicolon-separated CSV files), view summary statistics, and generate interactive charts for better insights into their holdings. With an intuitive interface, Portfolio Reader makes it simple to track asset allocation, performance, and diversification.

## Features
- Upload portfolio files (CSV, `;` separator)
- Display portfolio summary and key metrics
- Visualize asset allocation and performance with interactive charts
- User-friendly Streamlit interface

## Getting Started
1. Clone the repository.
2. Create and activate a Python virtual environment.
3. Install dependencies:
   ```
   pip install -r requirements.txt
   ```
4. Run the app:
   ```
   streamlit run Portfolio_Reader.py
   ```

## Requirements
- Python 3.7+
- Streamlit
- pandas, numpy, matplotlib, (and other dependencies listed in requirements.txt)

## License
This project is licensed under the MIT License.

## VS Code extension

The folder `vscode-extension/` contains a VS Code extension for the same CSV portfolio. Its package is `portfolio-reader-<version>.vsix`. The web app is at <https://giuseppedavidde.github.io/StreamLitPrj/Portfolio_Reader/>. See `vscode-extension/README.md`.
