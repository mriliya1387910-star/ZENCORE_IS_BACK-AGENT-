def draw_snake():
    """
    Draws a simple ASCII representation of a snake.
    """
    snake = [
        '  ________',
        ' |        |',
        ' |  O     |',
        ' |   \___/ |',
        ' |         |',
        ' |_________|'
    ]
    
    for line in snake:
        print(line)

# Draw the snake
if __name__ == "__main__":
    draw_snake()