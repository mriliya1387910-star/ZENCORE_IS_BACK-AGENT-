// Backend server for Restaurant Website
// Built with Node.js and Express

const express = require('express');
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;

// Middleware to serve static files (HTML, CSS, JS)
app.use(express.static('public'));
app.use(express.urlencoded({ extended: true }));

// Root route - serves the main page
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Menu API endpoint
app.get('/api/menu', (req, res) => {
    const menu = [
        { name: "Pasta Carbonara", description: "Classic Italian pasta with rich cheese and pancetta." },
        { name: "Grilled Salmon", description: "Fresh, lean salmon with lemon-dill sauce." },
        { name: "Fried Chicken", description: "Crispy, juicy chicken with honey-mustard glaze." }
    ];
    res.json(menu);
});

// Error handling for 404
app.use((req, res) => {
    res.status(404).send('<h1>Page Not Found</h1><p>The page you are looking for does not exist.</p>');
});

// Start the server
app.listen(PORT, () => {
    console.log(`✅ Restaurant Website backend running on http://localhost:${PORT}`);
    console.log(`📌 Built by Iliya Mohammadi (WooD!) and SadSad`);
});