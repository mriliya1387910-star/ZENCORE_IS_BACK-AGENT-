// JavaScript for Restaurant Website

document.addEventListener('DOMContentLoaded', function () {
    // Simple interaction: show a toast when page loads
    const hero = document.querySelector('.hero');
    if (hero) {
        hero.innerHTML += '<div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); background: rgba(255, 255, 255, 0.9); padding: 20px; border-radius: 15px; font-size: 1.2rem; color: #6a1b9a; box-shadow: 0 8px 32px rgba(0,0,0,0.2); pointer-events: none;">Welcome to our restaurant! 🍽️</div>';
    }

    // Add smooth scroll for navigation links (if implemented)
    const links = document.querySelectorAll('a[href^="#"]');
    links.forEach(link => {
        link.addEventListener('click', function(e) {
            e.preventDefault();
            const targetId = this.getAttribute('href');
            const targetElement = document.querySelector(targetId);
            if (targetElement) {
                window.scrollTo({
                    top: targetElement.offsetTop - 100,
                    behavior: 'smooth'
                });
            }
        });
    });

    // Menu item hover effect
    const menuItems = document.querySelectorAll('.menu-item');
    menuItems.forEach(item => {
        item.addEventListener('mouseenter', function() {
            this.style.transform = 'translateY(-5px)';
            this.style.transition = 'transform 0.3s ease';
        });
        item.addEventListener('mouseleave', function() {
            this.style.transform = 'translateY(0)';
        });
    });
});